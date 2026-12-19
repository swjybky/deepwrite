export interface TtsStreamPlayerOptions {
  onLevel?: (level: number) => void;
  onSegment?: (segmentIndex: number) => void;
  onEnded?: () => void;
  /** Test hook: supply a lightweight AudioContext implementation. */
  createContext?: () => AudioContext;
}

interface PlaybackChunk {
  buffer: AudioBuffer;
  offset: number;
  segmentIndex: number;
}

interface ScheduledChunk extends PlaybackChunk {
  startAt: number;
}

export interface TtsPlaybackPosition {
  segmentIndex: number;
  remainder: PlaybackChunk[];
}

export interface TtsStreamPlayer {
  start(rate?: number, position?: TtsPlaybackPosition): void;
  enqueuePcm16Base64(
    base64: string,
    sampleRate: number,
    segmentIndex?: number
  ): void;
  getPosition(firstIncompleteSegment: number): TtsPlaybackPosition;
  markStreamComplete(): void;
  pause(): void;
  resume(): void;
  setRate(rate: number): void;
  stop(): void;
  dispose(): void;
}

const MIN_RATE = 0.5;
const MAX_RATE = 2;
const DEFAULT_RATE = 1;
const SCHEDULE_AHEAD_SECONDS = 0.02;
// RMS rarely approaches 1 for speech. A modest visual boost keeps the
// equalizer bars lively without ever exceeding the documented 0..1 range.
const LEVEL_VISUAL_GAIN = 3.2;

function clampRate(rate: number): number {
  if (!Number.isFinite(rate)) return DEFAULT_RATE;
  return Math.min(MAX_RATE, Math.max(MIN_RATE, rate));
}

/**
 * Decode raw little-endian signed 16-bit PCM from Base64. Odd trailing bytes
 * are ignored so a truncated transport chunk never corrupts the frame.
 */
export function decodePcm16Base64(base64: string): Float32Array {
  const binary = atob(base64);
  const sampleCount = Math.floor(binary.length / 2);
  if (sampleCount === 0) return new Float32Array(0);
  const bytes = new Uint8Array(sampleCount * 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(sampleCount);
  for (let index = 0; index < sampleCount; index += 1) {
    const value = view.getInt16(index * 2, true);
    samples[index] = value < 0 ? value / 32_768 : value / 32_767;
  }
  return samples;
}

export function computeRmsLevel(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  const rms = Math.sqrt(energy / samples.length);
  return Math.min(1, rms * LEVEL_VISUAL_GAIN);
}

export function createTtsStreamPlayer(
  options: TtsStreamPlayerOptions = {}
): TtsStreamPlayer {
  let context: AudioContext | undefined;
  let currentRate = DEFAULT_RATE;
  let nextStartTime = 0;
  let streamFinished = false;
  let paused = false;
  let endedNotified = false;
  let disposed = false;
  let lastLevel = 0;
  const activeSources = new Map<AudioBufferSourceNode, ScheduledChunk>();

  function getContext(): AudioContext {
    if (!context) {
      context = options.createContext
        ? options.createContext()
        : new AudioContext();
    }
    return context;
  }

  function emitLevel(level: number): void {
    const next = Math.min(1, Math.max(0, level));
    if (next === lastLevel && next !== 0) return;
    lastLevel = next;
    options.onLevel?.(next);
  }

  function notifyEnded(): void {
    if (endedNotified || paused) return;
    endedNotified = true;
    options.onEnded?.();
  }

  function detachSource(source: AudioBufferSourceNode): void {
    source.onended = null;
    try {
      source.stop();
    } catch {
      // The source may not have started yet; stopping it is still safe.
    }
    try {
      source.disconnect();
    } catch {
      // Already disconnected.
    }
  }

  function clearSources(): void {
    for (const source of activeSources.keys()) detachSource(source);
    activeSources.clear();
  }

  function finishSource(source: AudioBufferSourceNode): void {
    if (!activeSources.delete(source)) return;
    const next = activeSources.values().next().value;
    if (next) options.onSegment?.(next.segmentIndex);
    if (streamFinished && activeSources.size === 0) notifyEnded();
  }

  function start(rate = DEFAULT_RATE, position?: TtsPlaybackPosition): void {
    if (disposed) return;
    clearSources();
    currentRate = clampRate(rate);
    nextStartTime = 0;
    streamFinished = false;
    paused = false;
    endedNotified = false;
    lastLevel = 0;
    options.onLevel?.(0);
    const audioContext = getContext();
    if (audioContext.state === "suspended") {
      void audioContext.resume().catch(() => undefined);
    }
    for (const chunk of position?.remainder ?? []) schedule(chunk);
  }

  function enqueuePcm16Base64(
    base64: string,
    sampleRate: number,
    segmentIndex = 0
  ): void {
    if (disposed || !Number.isFinite(sampleRate) || sampleRate <= 0) return;
    const samples = decodePcm16Base64(base64);
    if (samples.length === 0) return;
    emitLevel(computeRmsLevel(samples));
    const audioContext = getContext();
    const buffer = audioContext.createBuffer(1, samples.length, sampleRate);
    buffer.getChannelData(0).set(samples);
    schedule({ buffer, offset: 0, segmentIndex });
  }

  function schedule(chunk: PlaybackChunk): void {
    const { buffer, offset, segmentIndex } = chunk;
    const audioContext = getContext();
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = currentRate;
    source.connect(audioContext.destination);
    const startAt = Math.max(
      audioContext.currentTime + SCHEDULE_AHEAD_SECONDS,
      nextStartTime
    );
    source.onended = () => finishSource(source);
    if (activeSources.size === 0) options.onSegment?.(segmentIndex);
    activeSources.set(source, { buffer, offset, segmentIndex, startAt });
    source.start(startAt, offset);
    nextStartTime = startAt + (buffer.duration - offset) / currentRate;
  }

  function* remainingChunks(): Generator<PlaybackChunk> {
    const now = context?.currentTime ?? 0;
    for (const chunk of activeSources.values()) {
      const offset =
        chunk.offset + Math.max(0, now - chunk.startAt) * currentRate;
      if (offset < chunk.buffer.duration)
        yield {
          buffer: chunk.buffer,
          offset,
          segmentIndex: chunk.segmentIndex
        };
    }
  }

  function getPosition(firstIncompleteSegment: number): TtsPlaybackPosition {
    // Keep only the tail of the audible segment. If synthesis was cut short,
    // request that segment again so we never skip its missing audio.
    const remainder: PlaybackChunk[] = [];
    for (const chunk of remainingChunks()) {
      if (chunk.segmentIndex >= firstIncompleteSegment) break;
      if (remainder.length && chunk.segmentIndex !== remainder[0]!.segmentIndex)
        break;
      remainder.push(chunk);
    }
    return {
      segmentIndex: remainder[0]?.segmentIndex ?? firstIncompleteSegment,
      remainder
    };
  }

  function markStreamComplete(): void {
    if (disposed) return;
    streamFinished = true;
    if (activeSources.size === 0) notifyEnded();
  }

  function pause(): void {
    if (disposed) return;
    paused = true;
    options.onLevel?.(0);
    lastLevel = 0;
    if (context) void context.suspend().catch(() => undefined);
  }

  function resume(): void {
    if (disposed) return;
    paused = false;
    if (context) void context.resume().catch(() => undefined);
    if (streamFinished && activeSources.size === 0) notifyEnded();
  }

  function setRate(rate: number): void {
    if (disposed) return;
    const nextRate = clampRate(rate);
    if (nextRate === currentRate) return;
    // Future sources have absolute start times. Requeue them at the new
    // rate so the audio and the saved position stay on the same clock.
    const remaining = Array.from(remainingChunks());
    clearSources();
    nextStartTime = 0;
    currentRate = nextRate;
    for (const chunk of remaining) schedule(chunk);
    if (streamFinished && activeSources.size === 0) notifyEnded();
  }

  function stop(): void {
    clearSources();
    nextStartTime = 0;
    streamFinished = false;
    paused = false;
    endedNotified = false;
    lastLevel = 0;
    options.onLevel?.(0);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    clearSources();
    nextStartTime = 0;
    streamFinished = false;
    paused = false;
    options.onLevel?.(0);
    const audioContext = context;
    context = undefined;
    if (audioContext) void audioContext.close().catch(() => undefined);
  }

  return {
    start,
    enqueuePcm16Base64,
    getPosition,
    markStreamComplete,
    pause,
    resume,
    setRate,
    stop,
    dispose
  };
}
