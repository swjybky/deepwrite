import { safeStorage } from "electron";
import {
  VOICE_TTS_MAX_TEXT_LENGTH,
  VoiceTtsSpeakStreamInputSchema,
  type VoiceTtsLocalStatus,
  type VoiceTtsSettingsInput,
  type VoiceTtsSpeakStreamInput,
  type VoiceTtsSpeakStreamResult,
  type VoiceTtsStreamEvent
} from "@deepwrite/contracts";
import { electronRemoteFetch } from "../electron-remote-fetch";
import {
  VoiceTtsLocalManager,
  type TtsLocalManagerApi
} from "./tts-local-manager";
import { VoiceTtsPersistence, type TtsSecureStorage } from "./tts-persistence";
import { prepareTextForTts, splitTtsSegments } from "./tts-text-chunker";
import {
  streamCloudTtsSegment,
  type TtsCloudProviderConfig
} from "./tts-provider";
import type { VoiceFetcher } from "./voice-provider";

const LOCAL_SAMPLE_RATE = 24_000;
const LOCAL_CHUNK_BYTES = 32 * 1024;

export interface VoiceTtsServiceOptions {
  secureStorage?: TtsSecureStorage;
  fetcher?: VoiceFetcher;
  localManager?: TtsLocalManagerApi;
  chooseDirectory?: (ownerId: number) => Promise<string | null>;
  emitEvent?: (ownerId: number, event: VoiceTtsStreamEvent) => void;
}

interface PlaybackSession {
  requestId: string;
  startSegmentIndex: number;
  controller: AbortController;
}

type SynthesisResult =
  { ok: true; pcm: Buffer; sampleRate: number } | { ok: false; error: unknown };

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : "朗读失败，请稍后重试。";
}

export class VoiceTtsService {
  private readonly persistence: VoiceTtsPersistence;
  private readonly localManager: TtsLocalManagerApi;
  private readonly fetcher: VoiceFetcher;
  private readonly chooseDirectory:
    ((ownerId: number) => Promise<string | null>) | undefined;
  private readonly emitEvent: (
    ownerId: number,
    event: VoiceTtsStreamEvent
  ) => void;
  private readonly sessions = new Map<number, PlaybackSession>();

  constructor(userDataPath: string, options: VoiceTtsServiceOptions = {}) {
    this.persistence = new VoiceTtsPersistence(
      userDataPath,
      options.secureStorage ?? safeStorage
    );
    this.localManager =
      options.localManager ?? new VoiceTtsLocalManager(userDataPath);
    this.fetcher = options.fetcher ?? electronRemoteFetch;
    this.chooseDirectory = options.chooseDirectory;
    this.emitEvent = options.emitEvent ?? (() => undefined);
  }

  getSettings() {
    return this.persistence.getSettings();
  }

  saveSettings(input: VoiceTtsSettingsInput) {
    return this.persistence.saveSettings(input);
  }

  async speakStream(
    input: VoiceTtsSpeakStreamInput,
    ownerId: number
  ): Promise<VoiceTtsSpeakStreamResult> {
    const parsed = VoiceTtsSpeakStreamInputSchema.safeParse(input);
    if (!parsed.success)
      throw new Error("朗读请求无效，请重新选择正文后重试。");
    if (parsed.data.text.length > VOICE_TTS_MAX_TEXT_LENGTH)
      throw new Error("朗读文本过长，请分段朗读。");
    const segments = splitTtsSegments(prepareTextForTts(parsed.data.text));
    if (segments.length === 0)
      throw new Error("没有可朗读的正文内容，请重新选择后重试。");
    const startSegmentIndex = parsed.data.startSegmentIndex ?? 0;
    if (startSegmentIndex >= segments.length)
      throw new Error("朗读位置已失效，请重新选择正文后重试。");
    this.cancelOwner(ownerId);
    const session: PlaybackSession = {
      requestId: parsed.data.requestId,
      startSegmentIndex,
      controller: new AbortController()
    };
    this.sessions.set(ownerId, session);
    void this.run(parsed.data, segments, session, ownerId);
    return {
      requestId: parsed.data.requestId,
      totalSegments: segments.length
    };
  }

  private async run(
    input: VoiceTtsSpeakStreamInput,
    segments: string[],
    session: PlaybackSession,
    ownerId: number
  ): Promise<void> {
    const { requestId, controller } = session;
    const emit = (event: VoiceTtsStreamEvent) => {
      if (this.sessions.get(ownerId) !== session) return;
      this.emitEvent(ownerId, event);
    };
    try {
      const settings = await this.persistence.getSettings();
      const profileId = input.profileId ?? settings.activeProfileId;
      const profile = await this.persistence.resolve(profileId);
      if (controller.signal.aborted) return;
      const voice = input.voice ?? profile.voice;
      const speed = input.speed ?? settings.speed;
      emit({
        kind: "tts-start",
        requestId,
        totalSegments: segments.length,
        sampleRate: profileId === "local-kokoro" ? LOCAL_SAMPLE_RATE : 24_000
      });
      if (profileId === "local-kokoro") {
        await this.runLocal(
          segments,
          voice,
          settings.localCustomDir,
          session,
          emit
        );
      } else {
        const config: TtsCloudProviderConfig = {
          id: profileId,
          baseUrl: profile.baseUrl,
          model: profile.model,
          apiKey: profile.apiKey
        };
        await this.runCloud(segments, config, voice, speed, session, emit);
      }
      if (!controller.signal.aborted) {
        emit({ kind: "tts-done", requestId, totalSegments: segments.length });
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      emit({ kind: "tts-error", requestId, message: errorMessage(error) });
    } finally {
      if (this.sessions.get(ownerId) === session) this.sessions.delete(ownerId);
    }
  }

  private async runCloud(
    segments: string[],
    config: TtsCloudProviderConfig,
    voice: string,
    speed: number,
    session: PlaybackSession,
    emit: (event: VoiceTtsStreamEvent) => void
  ): Promise<void> {
    const { requestId, controller } = session;
    for (
      let segmentIndex = session.startSegmentIndex;
      segmentIndex < segments.length;
      segmentIndex += 1
    ) {
      controller.signal.throwIfAborted();
      await streamCloudTtsSegment({
        config,
        text: segments[segmentIndex]!,
        voice,
        speed,
        signal: controller.signal,
        fetcher: this.fetcher,
        onChunk: (pcm, sampleRate) => {
          if (controller.signal.aborted) return;
          emit({
            kind: "tts-chunk",
            requestId,
            segmentIndex,
            totalSegments: segments.length,
            pcm16Base64: pcm.toString("base64"),
            sampleRate
          });
        }
      });
      controller.signal.throwIfAborted();
      emit({
        kind: "tts-segment-done",
        requestId,
        segmentIndex,
        totalSegments: segments.length
      });
    }
  }

  private async runLocal(
    segments: string[],
    voice: string,
    customDir: string,
    session: PlaybackSession,
    emit: (event: VoiceTtsStreamEvent) => void
  ): Promise<void> {
    const { requestId, controller } = session;
    const synthesize = (index: number): Promise<SynthesisResult> =>
      this.localManager
        .synthesizeSegment({
          text: segments[index]!,
          voice,
          customDir,
          signal: controller.signal
        })
        .then(
          (result) => ({
            ok: true as const,
            pcm: result.pcm,
            sampleRate: result.sampleRate
          }),
          (error: unknown) => ({ ok: false as const, error })
        );
    let pending: Promise<SynthesisResult> | undefined = synthesize(
      session.startSegmentIndex
    );
    for (
      let index = session.startSegmentIndex;
      index < segments.length;
      index += 1
    ) {
      const current = pending!;
      pending = index + 1 < segments.length ? synthesize(index + 1) : undefined;
      const result = await current;
      controller.signal.throwIfAborted();
      if (!result.ok) throw result.error;
      const { pcm, sampleRate } = result;
      for (let offset = 0; offset < pcm.length; offset += LOCAL_CHUNK_BYTES) {
        const end = Math.min(offset + LOCAL_CHUNK_BYTES, pcm.length);
        const evenEnd = end - ((end - offset) % 2);
        if (evenEnd <= offset) continue;
        emit({
          kind: "tts-chunk",
          requestId,
          segmentIndex: index,
          totalSegments: segments.length,
          pcm16Base64: pcm.subarray(offset, evenEnd).toString("base64"),
          sampleRate
        });
      }
      controller.signal.throwIfAborted();
      emit({
        kind: "tts-segment-done",
        requestId,
        segmentIndex: index,
        totalSegments: segments.length
      });
    }
  }

  cancel(requestId: string, ownerId: number): boolean {
    const session = this.sessions.get(ownerId);
    if (!session || session.requestId !== requestId) return false;
    session.controller.abort();
    return true;
  }

  cancelOwner(ownerId: number): void {
    this.sessions.get(ownerId)?.controller.abort();
  }

  async getLocalStatus(): Promise<VoiceTtsLocalStatus> {
    const settings = await this.persistence.getSettings();
    return this.localManager.getStatus(settings.localCustomDir);
  }

  async installLocal(
    input: { mirrorBaseUrl?: string | undefined } | undefined,
    ownerId: number
  ): Promise<VoiceTtsLocalStatus> {
    const settings = await this.persistence.getSettings();
    const mirrorBaseUrl = input?.mirrorBaseUrl ?? settings.localMirrorBaseUrl;
    const status = await this.localManager.install(
      {
        mirrorBaseUrl,
        customDir: settings.localCustomDir
      },
      (next) => this.emitEvent(ownerId, { kind: "local-status", status: next })
    );
    this.emitEvent(ownerId, { kind: "local-status", status });
    return status;
  }

  async cancelLocalInstall(ownerId: number): Promise<VoiceTtsLocalStatus> {
    const status = await this.localManager.cancelInstall();
    this.emitEvent(ownerId, { kind: "local-status", status });
    return status;
  }

  async uninstallLocal(ownerId: number): Promise<VoiceTtsLocalStatus> {
    const settings = await this.persistence.getSettings();
    const status = await this.localManager.uninstall(settings.localCustomDir);
    this.emitEvent(ownerId, { kind: "local-status", status });
    return status;
  }

  async chooseLocalDirectory(
    ownerId: number
  ): Promise<VoiceTtsLocalStatus | null> {
    if (!this.chooseDirectory) return null;
    const directory = await this.chooseDirectory(ownerId);
    if (!directory) return null;
    await this.persistence.updateLocalCustomDir(directory);
    const status = await this.localManager.getStatus(directory);
    this.emitEvent(ownerId, { kind: "local-status", status });
    return status;
  }
}
