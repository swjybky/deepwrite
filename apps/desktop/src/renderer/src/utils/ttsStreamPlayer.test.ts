import { describe, expect, it, vi } from "vitest";
import { stretchSpeech } from "./ttsTempo";
import {
  computeRmsLevel,
  createTtsStreamPlayer,
  decodePcm16Base64
} from "./ttsStreamPlayer";

function base64FromBytes(bytes: number[]): string {
  return btoa(String.fromCharCode(...bytes));
}

function pcm16Base64(samples: number[]): string {
  const bytes: number[] = [];
  for (const sample of samples) {
    const value = sample & 0xffff;
    bytes.push(value & 0xff, (value >> 8) & 0xff);
  }
  return base64FromBytes(bytes);
}

interface FakeSource {
  buffer: FakeBuffer | null;
  playbackRate: { value: number };
  onended: (() => void) | null;
  startedAt: number | null;
  offset: number;
  stopped: boolean;
  connected: boolean;
  connect: (destination: unknown) => void;
  disconnect: () => void;
  start: (at: number, offset?: number) => void;
  stop: () => void;
}

interface FakeBuffer {
  duration: number;
  data: Float32Array;
  getChannelData: () => Float32Array;
}

function createFakeContext() {
  const sources: FakeSource[] = [];
  const context = {
    currentTime: 0,
    state: "running" as AudioContextState,
    destination: {},
    createBuffer: (
      _channels: number,
      length: number,
      sampleRate: number
    ): FakeBuffer => {
      const data = new Float32Array(length);
      return {
        duration: length / sampleRate,
        data,
        getChannelData() {
          return data;
        }
      };
    },
    createBufferSource: (): FakeSource => {
      const source: FakeSource = {
        buffer: null,
        playbackRate: { value: 1 },
        onended: null,
        startedAt: null,
        offset: 0,
        stopped: false,
        connected: false,
        connect() {
          source.connected = true;
        },
        disconnect() {
          source.connected = false;
        },
        start(at: number, offset = 0) {
          source.startedAt = at;
          source.offset = offset;
        },
        stop() {
          source.stopped = true;
        }
      };
      sources.push(source);
      return source;
    },
    resume: vi.fn(async () => {
      context.state = "running";
    }),
    suspend: vi.fn(async () => {
      context.state = "suspended";
    }),
    close: vi.fn(async () => {
      context.state = "closed";
    })
  };
  return { context, sources };
}

describe("decodePcm16Base64", () => {
  it("decodes little-endian signed 16-bit samples into normalized floats", () => {
    const decoded = decodePcm16Base64(
      pcm16Base64([0, 32767, -32768, 16384, -16384])
    );
    expect(decoded).toHaveLength(5);
    expect(decoded[0]).toBe(0);
    expect(decoded[1]).toBe(1);
    expect(decoded[2]).toBe(-1);
    expect(decoded[3]).toBeCloseTo(16384 / 32767);
    expect(decoded[4]).toBeCloseTo(-16384 / 32768);
  });

  it("ignores an odd trailing byte instead of shifting samples", () => {
    const decoded = decodePcm16Base64(base64FromBytes([0x34, 0x12, 0xff]));
    expect(decoded).toHaveLength(1);
    expect(decoded[0]).toBeCloseTo(0x1234 / 32767);
  });

  it("returns an empty buffer for empty or single-byte payloads", () => {
    expect(decodePcm16Base64("")).toHaveLength(0);
    expect(decodePcm16Base64(base64FromBytes([0x7f]))).toHaveLength(0);
  });
});

describe("computeRmsLevel", () => {
  it("stays inside 0..1 and is zero for silence", () => {
    expect(computeRmsLevel(new Float32Array(0))).toBe(0);
    expect(computeRmsLevel(new Float32Array([0, 0, 0]))).toBe(0);
    const level = computeRmsLevel(new Float32Array([0.25, -0.25, 0.25, -0.25]));
    expect(level).toBeGreaterThan(0);
    expect(level).toBeLessThanOrEqual(1);
  });
});

describe("pitch-preserving speech tempo", () => {
  it("stretches a 5 ms segment tail without padding it with silence", () => {
    const tail = new Float32Array(120).fill(0.25);
    const output = stretchSpeech(tail, 24000, 0.5);
    expect(output).toHaveLength(240);
    expect(output.every((sample) => sample === 0.25)).toBe(true);
  });

  it.each([0.5, 0.85, 1, 1.25, 1.5, 2])(
    "keeps a 217 Hz voice fundamental at %sx",
    (rate) => {
      const sampleRate = 24000;
      const input = Float32Array.from({ length: sampleRate }, (_, i) =>
        Math.sin((2 * Math.PI * 217 * i) / sampleRate)
      );
      const output = stretchSpeech(input, sampleRate, rate);
      expect(output.length).toBe(Math.round(sampleRate / rate));
      const cycles = output.filter(
        (v, i) => v > 0 && output[i - 1]! <= 0
      ).length;
      // Counting full cycles is accurate to one period at the cut.
      expect(
        Math.abs(cycles - (217 * output.length) / sampleRate)
      ).toBeLessThanOrEqual(1);
      if (rate === 1) expect(output).toBe(input);
    }
  );
});

describe("createTtsStreamPlayer", () => {
  it("schedules chunks gaplessly with the current playback rate", () => {
    const { context, sources } = createFakeContext();
    const player = createTtsStreamPlayer({
      createContext: () => context as unknown as AudioContext
    });
    player.start(1);
    player.enqueuePcm16Base64(
      pcm16Base64(new Array(4_800).fill(1_000)),
      24_000
    );
    player.enqueuePcm16Base64(
      pcm16Base64(new Array(2_400).fill(1_000)),
      24_000
    );

    expect(sources).toHaveLength(2);
    expect(sources[0]!.startedAt).toBeCloseTo(0.02);
    expect(sources[0]!.playbackRate.value).toBe(1);
    expect(sources[1]!.startedAt).toBeCloseTo(0.22);
    expect(sources[1]!.playbackRate.value).toBe(1);
    player.dispose();
  });

  it("divides scheduled duration by the playback rate", () => {
    const { context, sources } = createFakeContext();
    const player = createTtsStreamPlayer({
      createContext: () => context as unknown as AudioContext
    });
    player.start(2);
    player.enqueuePcm16Base64(
      pcm16Base64(new Array(4_800).fill(1_000)),
      24_000
    );
    expect(sources[0]!.playbackRate.value).toBe(1);
    expect(sources[0]!.buffer!.duration).toBeCloseTo(0.1);
    player.enqueuePcm16Base64(
      pcm16Base64(new Array(4_800).fill(1_000)),
      24_000
    );
    expect(sources[1]!.startedAt).toBeCloseTo(0.12);
    player.dispose();
  });

  it("groups short network packets at speed, flushing each paragraph separately", () => {
    const { context, sources } = createFakeContext();
    const onSegment = vi.fn();
    const player = createTtsStreamPlayer({
      createContext: () => context as unknown as AudioContext,
      onSegment
    });
    player.start(2);
    const packet = pcm16Base64(new Array(960).fill(200));
    for (let i = 0; i < 3; i++) player.enqueuePcm16Base64(packet, 24000, 0, 3);
    player.enqueuePcm16Base64(packet, 24000, 1, 16);
    player.markSegmentComplete();
    expect(sources.map((s) => s.buffer!.duration)).toEqual([0.06, 0.02]);
    expect(onSegment.mock.calls).toEqual([[0, 3]]);
    sources[0]!.onended?.();
    expect(onSegment.mock.calls).toEqual([
      [0, 3],
      [1, 16]
    ]);
    player.dispose();
  });

  it("notifies once after the last buffered source drains", () => {
    const { context, sources } = createFakeContext();
    const onEnded = vi.fn();
    const player = createTtsStreamPlayer({
      createContext: () => context as unknown as AudioContext,
      onEnded
    });
    player.start();
    player.enqueuePcm16Base64(pcm16Base64([1_000, -1_000]), 24_000);
    player.enqueuePcm16Base64(pcm16Base64([1_000, -1_000]), 24_000);
    player.markStreamComplete();
    expect(onEnded).not.toHaveBeenCalled();

    sources[0]!.onended?.();
    expect(onEnded).not.toHaveBeenCalled();
    sources[1]!.onended?.();
    expect(onEnded).toHaveBeenCalledTimes(1);
    sources[1]!.onended?.();
    expect(onEnded).toHaveBeenCalledTimes(1);
    player.dispose();
  });

  it("ends immediately when the stream completes with nothing buffered", () => {
    const { context } = createFakeContext();
    const onEnded = vi.fn();
    const player = createTtsStreamPlayer({
      createContext: () => context as unknown as AudioContext,
      onEnded
    });
    player.start();
    player.markStreamComplete();
    expect(onEnded).toHaveBeenCalledTimes(1);
    player.dispose();
  });

  it("does not notify while paused, then ends after resume drains", () => {
    const { context, sources } = createFakeContext();
    const onEnded = vi.fn();
    const player = createTtsStreamPlayer({
      createContext: () => context as unknown as AudioContext,
      onEnded
    });
    player.start();
    player.enqueuePcm16Base64(pcm16Base64([1_000]), 24_000);
    player.markStreamComplete();
    player.pause();
    sources[0]!.onended?.();
    expect(onEnded).not.toHaveBeenCalled();
    player.resume();
    expect(onEnded).toHaveBeenCalledTimes(1);
    player.dispose();
  });

  it("tracks playback instead of prefetch and only keeps the unfinished segment on stop", () => {
    const { context, sources } = createFakeContext();
    const onSegment = vi.fn();
    const player = createTtsStreamPlayer({
      createContext: () => context as unknown as AudioContext,
      onSegment
    });
    player.start();
    for (const segment of [0, 1, 1, 2])
      player.enqueuePcm16Base64(
        pcm16Base64([1000, 1000]),
        2,
        segment,
        segment * 17
      );
    expect(onSegment.mock.calls).toEqual([[0, 0]]);
    context.currentTime = 1.52;
    sources[0]!.onended?.();
    expect(onSegment.mock.calls).toEqual([
      [0, 0],
      [1, 17]
    ]);
    player.pause();
    const position = player.getPosition(3);
    expect(position.segmentIndex).toBe(1);
    expect(position.remainder[0]?.paragraphStart).toBe(17);
    expect(position.remainder.map((chunk) => chunk.offset)).toEqual([0.5, 0]);
    player.dispose();

    const next = createFakeContext();
    const resumed = createTtsStreamPlayer({
      createContext: () => next.context as unknown as AudioContext
    });
    resumed.start(1, position);
    expect(next.sources).toHaveLength(2);
    expect(next.sources[0]!.offset).toBeCloseTo(0.5);
    expect(next.sources[1]!.startedAt).toBeCloseTo(0.52);
    next.context.currentTime = 1.53;
    expect(resumed.getPosition(2)).toEqual({ segmentIndex: 2, remainder: [] });
    resumed.dispose();
  });

  it("restarts partially synthesized audio at its own segment after a disconnect", () => {
    const { context } = createFakeContext();
    const player = createTtsStreamPlayer({
      createContext: () => context as unknown as AudioContext
    });
    player.start();
    player.enqueuePcm16Base64(pcm16Base64([1000]), 1, 4);
    context.currentTime = 0.52;
    expect(player.getPosition(4)).toEqual({ segmentIndex: 4, remainder: [] });
    player.dispose();
  });

  it("reschedules the unplayed audio at the new rate and keeps the offset", () => {
    const { context, sources } = createFakeContext();
    const player = createTtsStreamPlayer({
      createContext: () => context as unknown as AudioContext
    });
    player.start();
    const second = pcm16Base64(new Array(24000).fill(1000));
    player.enqueuePcm16Base64(second, 24000, 0);
    player.enqueuePcm16Base64(second, 24000, 1);
    context.currentTime = 0.42;
    player.setRate(1.5);
    expect(sources[0]!.stopped).toBe(true);
    expect(sources[2]!.playbackRate.value).toBe(1);
    expect(sources[2]!.offset).toBeCloseTo(0.4 / 1.5);
    expect(sources[3]!.startedAt).toBeCloseTo(0.84);
    context.currentTime = 0.64;
    expect(player.getPosition(2).remainder[0]!.offset).toBeCloseTo(0.7);
    player.setRate(99);
    expect(sources.at(-1)!.buffer!.duration).toBeCloseTo(0.5);
    player.setRate(0.1);
    expect(sources.at(-1)!.buffer!.duration).toBeCloseTo(2);
    player.setRate(Number.NaN);
    expect(sources.at(-1)!.buffer!.duration).toBeCloseTo(1);
    player.dispose();
  });

  it("stop clears scheduled audio and dispose closes the context", () => {
    const { context, sources } = createFakeContext();
    const player = createTtsStreamPlayer({
      createContext: () => context as unknown as AudioContext
    });
    player.start();
    player.enqueuePcm16Base64(pcm16Base64([1_000]), 24_000);
    player.stop();
    expect(sources[0]!.stopped).toBe(true);
    expect(sources[0]!.connected).toBe(false);
    expect(context.close).not.toHaveBeenCalled();
    player.dispose();
    expect(context.close).toHaveBeenCalledTimes(1);
  });

  it("applies high-water backpressure and resumes only after draining to low water", () => {
    const { context, sources } = createFakeContext();
    const onBackpressureChange = vi.fn();
    const player = createTtsStreamPlayer({
      createContext: () => context as unknown as AudioContext,
      highWaterSeconds: 2,
      lowWaterSeconds: 0.8,
      onBackpressureChange
    });
    player.start(1);
    const halfSecond = pcm16Base64(new Array(12_000).fill(1_000));
    const oneSecond = pcm16Base64(new Array(24_000).fill(1_000));

    player.enqueuePcm16Base64(oneSecond, 24_000, 0, 0);
    player.enqueuePcm16Base64(halfSecond, 24_000, 1, 10);
    expect(onBackpressureChange).not.toHaveBeenCalled();
    expect(player.getBufferedSeconds()).toBeCloseTo(1.5, 2);

    // Reaching >= highWaterSeconds (2.5s >= 2s) pauses upstream once.
    player.enqueuePcm16Base64(oneSecond, 24_000, 2, 20);
    expect(onBackpressureChange.mock.calls).toEqual([[true]]);

    // Additional in-flight chunks do not emit duplicate pause callbacks.
    player.enqueuePcm16Base64(halfSecond, 24_000, 3, 30);
    expect(onBackpressureChange.mock.calls).toEqual([[true]]);

    // Drain chunk 0 (1s) and chunk 1 (0.5s): 1.5s remains (> 0.8s low water).
    context.currentTime = 1.02;
    sources[0]!.onended?.();
    context.currentTime = 1.52;
    sources[1]!.onended?.();
    expect(onBackpressureChange.mock.calls).toEqual([[true]]);

    // Drain chunk 2 (1s): 0.5s remains (<= 0.8s low water) -> resume upstream!
    context.currentTime = 2.52;
    sources[2]!.onended?.();
    expect(onBackpressureChange.mock.calls).toEqual([[true], [false]]);
    player.dispose();
  });

  it("pauses upstream immediately on user pause and keeps backpressure after resume if still above low water", () => {
    const { context, sources } = createFakeContext();
    const onBackpressureChange = vi.fn();
    const onLevel = vi.fn();
    const player = createTtsStreamPlayer({
      createContext: () => context as unknown as AudioContext,
      highWaterSeconds: 2,
      lowWaterSeconds: 0.8,
      onBackpressureChange,
      onLevel
    });
    player.start(1);
    const oneSecond = pcm16Base64(new Array(24_000).fill(4_000));
    player.enqueuePcm16Base64(oneSecond, 24_000, 0, 0);
    expect(onBackpressureChange).not.toHaveBeenCalled();

    // User pause blocks upstream even below high water.
    player.pause();
    expect(onBackpressureChange.mock.calls).toEqual([[true]]);
    onLevel.mockClear();

    // In-flight chunk arriving while paused keeps equalizer silent and does not unpause.
    player.enqueuePcm16Base64(oneSecond, 24_000, 1, 10);
    expect(onLevel).not.toHaveBeenCalled();
    expect(onBackpressureChange.mock.calls).toEqual([[true]]);

    // Buffered is now 2s (>= high water): resuming playback keeps upstream paused until buffer drains!
    player.resume();
    expect(onBackpressureChange.mock.calls).toEqual([[true]]);

    // Drain chunk 0 (1s left > 0.8s) -> still paused; drain chunk 1 (0s left <= 0.8s) -> resumes.
    context.currentTime = 1.02;
    sources[0]!.onended?.();
    expect(onBackpressureChange.mock.calls).toEqual([[true]]);
    context.currentTime = 2.02;
    sources[1]!.onended?.();
    expect(onBackpressureChange.mock.calls).toEqual([[true], [false]]);
    player.dispose();
  });

  it("re-evaluates watermark backpressure when playback rate changes and stays silent on stop", () => {
    const { context } = createFakeContext();
    const onBackpressureChange = vi.fn();
    const player = createTtsStreamPlayer({
      createContext: () => context as unknown as AudioContext,
      highWaterSeconds: 2,
      lowWaterSeconds: 0.8,
      onBackpressureChange
    });
    player.start(1);
    const chunk = pcm16Base64(new Array(36_000).fill(1_000)); // 1.5s at 1x
    player.enqueuePcm16Base64(chunk, 24_000, 0, 0);
    expect(onBackpressureChange).not.toHaveBeenCalled();

    // Slowing down to 0.5x doubles playback buffer to 3s >= 2s -> pause upstream.
    player.setRate(0.5);
    expect(onBackpressureChange.mock.calls).toEqual([[true]]);

    // Speeding up to 2x shrinks playback buffer to 0.75s <= 0.8s -> resume upstream.
    player.setRate(2);
    expect(onBackpressureChange.mock.calls).toEqual([[true], [false]]);

    player.pause();
    expect(onBackpressureChange.mock.calls).toEqual([[true], [false], [true]]);
    player.stop();
    expect(onBackpressureChange.mock.calls).toEqual([[true], [false], [true]]);
    player.dispose();
  });
});
