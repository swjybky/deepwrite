import { randomUUID } from "node:crypto";
import { safeStorage } from "electron";
import type { SiteToolAccess } from "../deepwrite-site-tools";
import { resolveSiteVoice, withSiteKeyStatus } from "./site-voice";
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
import { splitTtsSegments, type TtsSegment } from "./tts-text-chunker";
import {
  streamCloudTtsSegment,
  type TtsCloudProviderConfig
} from "./tts-provider";
import type { VoiceFetcher } from "./voice-provider";

const LOCAL_SAMPLE_RATE = 24_000;
const LOCAL_CHUNK_BYTES = 32 * 1024;

export interface VoiceTtsServiceOptions {
  siteTools?: SiteToolAccess;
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
  paused: boolean;
  resumeWaiters: Set<() => void>;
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
  private readonly siteTools: SiteToolAccess | undefined;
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
    this.siteTools = options.siteTools;
    this.fetcher = options.fetcher ?? electronRemoteFetch;
    this.chooseDirectory = options.chooseDirectory;
    this.emitEvent = options.emitEvent ?? (() => undefined);
  }

  async getSettings() {
    return withSiteKeyStatus(
      await this.persistence.getSettings(),
      this.siteTools
    );
  }

  async saveSettings(input: VoiceTtsSettingsInput) {
    return withSiteKeyStatus(
      await this.persistence.saveSettings(input),
      this.siteTools
    );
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
    const segments = splitTtsSegments(parsed.data.text);
    if (segments.length === 0)
      throw new Error("没有可朗读的正文内容，请重新选择后重试。");
    const startSegmentIndex = parsed.data.startSegmentIndex ?? 0;
    if (startSegmentIndex >= segments.length)
      throw new Error("朗读位置已失效，请重新选择正文后重试。");
    this.cancelOwner(ownerId);
    const session: PlaybackSession = {
      requestId: parsed.data.requestId,
      startSegmentIndex,
      controller: new AbortController(),
      paused: false,
      resumeWaiters: new Set()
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
    segments: TtsSegment[],
    session: PlaybackSession,
    ownerId: number
  ): Promise<void> {
    const { requestId, controller } = session;
    const emit = (event: VoiceTtsStreamEvent) => {
      if (this.sessions.get(ownerId) !== session) return;
      this.emitEvent(ownerId, event);
    };
    let signal = controller.signal;
    try {
      const settings = await this.persistence.getSettings();
      const profileId = input.profileId ?? settings.activeProfileId;
      const profile = settings.profiles.find(
        (entry) => entry.id === profileId
      )!;
      if (controller.signal.aborted) return;
      const voice = input.voice ?? profile.voice;
      let config: TtsCloudProviderConfig | undefined;
      if (profileId === "official-site") {
        if (voice !== "stella" && voice !== "tide")
          throw new Error("请选择官方小站预设音色。");
        const site = await resolveSiteVoice(this.siteTools, "tts", settings);
        signal = AbortSignal.any([controller.signal, site.signal]);
        config = {
          id: profileId,
          baseUrl: site.baseUrl,
          apiKey: site.apiKey,
          model: profile.model,
          site: { version: site.version, groupId: randomUUID() }
        };
      } else if (profileId !== "local-kokoro") {
        config = await this.persistence.resolve(profileId);
      }
      signal.throwIfAborted();
      emit({
        kind: "tts-start",
        requestId,
        totalSegments: segments.length,
        sampleRate: profileId === "local-kokoro" ? LOCAL_SAMPLE_RATE : 24_000
      });
      if (config) {
        await this.runCloud(segments, config, voice, session, emit, signal);
      } else {
        await this.runLocal(
          segments,
          voice,
          settings.localCustomDir,
          session,
          emit
        );
      }
      signal.throwIfAborted();
      emit({ kind: "tts-done", requestId, totalSegments: segments.length });
    } catch (error) {
      if (controller.signal.aborted) return;
      emit({
        kind: "tts-error",
        requestId,
        ...(signal.aborted
          ? {
              cancelled: true as const,
              message: "官方小站 Key 已变更，朗读已停止。"
            }
          : { message: errorMessage(error) })
      });
    } finally {
      session.resumeWaiters.clear();
      if (this.sessions.get(ownerId) === session) this.sessions.delete(ownerId);
    }
  }

  private waitUntilResumed(
    session: PlaybackSession,
    signal: AbortSignal
  ): Promise<void> {
    signal.throwIfAborted();
    if (!session.paused) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        session.resumeWaiters.delete(onResume);
        signal.removeEventListener("abort", onAbort);
      };
      const onResume = () => {
        cleanup();
        if (signal.aborted) {
          reject(signal.reason);
          return;
        }
        resolve();
      };
      const onAbort = () => {
        cleanup();
        reject(signal.reason);
      };
      session.resumeWaiters.add(onResume);
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) {
        onAbort();
      } else if (!session.paused) {
        onResume();
      }
    });
  }

  private async runCloud(
    segments: TtsSegment[],
    config: TtsCloudProviderConfig,
    voice: string,
    session: PlaybackSession,
    emit: (event: VoiceTtsStreamEvent) => void,
    signal: AbortSignal
  ): Promise<void> {
    const { requestId } = session;
    for (
      let segmentIndex = session.startSegmentIndex;
      segmentIndex < segments.length;
      segmentIndex += 1
    ) {
      await this.waitUntilResumed(session, signal);
      signal.throwIfAborted();
      await streamCloudTtsSegment({
        config,
        text: segments[segmentIndex]!.text,
        voice,
        // The renderer applies tempo once, including changes during playback.
        speed: 1,
        signal,
        fetcher: this.fetcher,
        onChunk: (pcm, sampleRate) => {
          if (signal.aborted) return;
          emit({
            kind: "tts-chunk",
            paragraphStart: segments[segmentIndex]!.paragraphStart,
            requestId,
            segmentIndex,
            totalSegments: segments.length,
            pcm16Base64: pcm.toString("base64"),
            sampleRate
          });
        }
      });
      signal.throwIfAborted();
      emit({
        kind: "tts-segment-done",
        requestId,
        segmentIndex,
        totalSegments: segments.length
      });
    }
  }

  private async runLocal(
    segments: TtsSegment[],
    voice: string,
    customDir: string,
    session: PlaybackSession,
    emit: (event: VoiceTtsStreamEvent) => void
  ): Promise<void> {
    const { requestId, controller } = session;
    const synthesize = (index: number): Promise<SynthesisResult> =>
      this.localManager
        .synthesizeSegment({
          text: segments[index]!.text,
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
    let pending: Promise<SynthesisResult> | undefined;
    for (
      let index = session.startSegmentIndex;
      index < segments.length;
      index += 1
    ) {
      await this.waitUntilResumed(session, controller.signal);
      const current = pending ?? synthesize(index);
      pending =
        !session.paused && index + 1 < segments.length
          ? synthesize(index + 1)
          : undefined;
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
          paragraphStart: segments[index]!.paragraphStart,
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

  setPaused(requestId: string, paused: boolean, ownerId: number): boolean {
    const session = this.sessions.get(ownerId);
    if (!session || session.requestId !== requestId) return false;
    if (session.paused === paused) return true;
    session.paused = paused;
    if (!paused) {
      for (const wake of Array.from(session.resumeWaiters)) wake();
    }
    return true;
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
