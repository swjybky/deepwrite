import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { SiteToolAccess } from "../deepwrite-site-tools";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultVoiceTtsSettings,
  type VoiceTtsLocalStatus,
  type VoiceTtsProfileId,
  type VoiceTtsSettingsInput,
  type VoiceTtsStreamEvent
} from "@deepwrite/contracts";
import { VoiceTtsService } from "./tts-service";
import type { TtsLocalManagerApi } from "./tts-local-manager";
import type { VoiceFetcher } from "./voice-provider";
import { testSecureStorage } from "./voice-test-support";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))
  );
});

function settingsInput(
  activeProfileId: VoiceTtsProfileId
): VoiceTtsSettingsInput {
  const settings = createDefaultVoiceTtsSettings();
  return {
    ...settings,
    activeProfileId,
    profiles: settings.profiles.map(({ id, baseUrl, model, voice }) => ({
      id,
      baseUrl,
      model,
      voice,
      apiKey:
        id === "local-kokoro" || id === "official-site"
          ? ""
          : "invalid-tts-test-key"
    }))
  };
}

function sseResponse(events: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events)
        controller.enqueue(encoder.encode(`data: ${event}\n\n`));
      controller.close();
    }
  });
  return new Response(body, { status: 200 });
}

function status(
  overrides: Partial<VoiceTtsLocalStatus> = {}
): VoiceTtsLocalStatus {
  return {
    state: "installed",
    platformSupported: true,
    runtimeInstalled: true,
    modelInstalled: true,
    installDir: "/tmp/tts-local",
    runtimeVersion: "2.0.3",
    modelId: "kokoro-int8-multi-lang-v1_1",
    ...overrides
  };
}

function localManager(
  overrides: Partial<TtsLocalManagerApi> = {}
): TtsLocalManagerApi {
  return {
    getStatus: vi.fn(async () => status()),
    install: vi.fn(async (_options, onStatus) => {
      onStatus(status({ state: "installing" }));
      return status();
    }),
    cancelInstall: vi.fn(async () => status({ state: "not-installed" })),
    uninstall: vi.fn(async () => status({ state: "not-installed" })),
    synthesizeSegment: vi.fn(async () => ({
      pcm: Buffer.alloc(64, 1),
      sampleRate: 24_000
    })),
    ...overrides
  };
}

async function setup(options: {
  activeProfileId: VoiceTtsProfileId;
  fetcher?: VoiceFetcher;
  siteTools?: SiteToolAccess;
  localManager?: TtsLocalManagerApi;
  chooseDirectory?: (ownerId: number) => Promise<string | null>;
}) {
  const root = await mkdtemp(join(tmpdir(), "deepwrite-tts-service-"));
  roots.push(root);
  const events: VoiceTtsStreamEvent[] = [];
  const service = new VoiceTtsService(root, {
    secureStorage: testSecureStorage,
    ...(options.siteTools ? { siteTools: options.siteTools } : {}),
    fetcher: options.fetcher ?? vi.fn<VoiceFetcher>(),
    localManager: options.localManager ?? localManager(),
    ...(options.chooseDirectory
      ? { chooseDirectory: options.chooseDirectory }
      : {}),
    emitEvent: (_ownerId, event) => {
      events.push(event);
    }
  });
  await service.saveSettings(settingsInput(options.activeProfileId));
  return { service, events, root };
}

function kinds(events: VoiceTtsStreamEvent[]) {
  return events.map((event) => event.kind);
}

describe("VoiceTtsService", () => {
  it("groups site TTS segments under one key and uses distinct request IDs and a private voice preset", async () => {
    const key = new AbortController();
    const fetcher = vi
      .fn<VoiceFetcher>()
      .mockImplementation(async () => new Response(new Uint8Array([1, 2])));
    const resolve = vi.fn(async () => ({
      apiKey: "site-tts-secret",
      baseUrl: "https://site.example.test/v1/tools",
      signal: key.signal
    }));
    const { service, events, root } = await setup({
      activeProfileId: "deepseek-api",
      fetcher,
      siteTools: { hasKey: async () => true, resolve }
    });
    const settings = settingsInput("official-site");
    settings.sitePriceVersion = "r1";
    settings.profiles.find((p) => p.id === "official-site")!.voice = "tide";
    const saved = await service.saveSettings(settings);
    expect(saved.editorButtonEnabled).toBe(false);
    expect(saved.profiles.find((p) => p.id === "deepseek-api")?.voice).toBe(
      "stella"
    );
    expect(
      await readFile(join(root, "config", "voice-tts.json"), "utf8")
    ).not.toContain("site-tts-secret");
    await service.speakStream(
      { requestId: "site", text: `第一句话。${"后".repeat(80)}。` },
      7
    );
    await vi.waitFor(() => expect(kinds(events)).toContain("tts-done"));
    expect(resolve).toHaveBeenCalledOnce();
    expect(resolve).toHaveBeenCalledWith("tts", "r1");
    expect(fetcher).toHaveBeenCalledTimes(2);
    const headers = fetcher.mock.calls.map(([url, init]) => {
      expect(url).toBe("https://site.example.test/v1/tools/tts");
      expect(init?.redirect).toBe("error");
      expect(JSON.parse(String(init?.body))).toEqual({
        text: expect.any(String),
        voice_id: "tide",
        format: "pcm",
        filter_markdown: true
      });
      expect(init?.headers).toMatchObject({
        Authorization: "Bearer site-tts-secret",
        "X-Price-Version": "r1",
        "Idempotency-Key": expect.any(String),
        "X-Tool-Group": expect.any(String)
      });
      return new Headers(init?.headers);
    });
    expect(headers[0]!.get("X-Tool-Group")).toBe(
      headers[1]!.get("X-Tool-Group")
    );
    expect(headers[0]!.get("Idempotency-Key")).not.toBe(
      headers[1]!.get("Idempotency-Key")
    );
  });

  it("cancels a pending PCM read on key rotation and discards subsequent segments", async () => {
    const key = new AbortController();
    const cancel = vi.fn();
    const fetcher = vi
      .fn<VoiceFetcher>()
      .mockImplementation(
        async () => new Response(new ReadableStream({ cancel }))
      );
    const { service, events } = await setup({
      activeProfileId: "deepseek-api",
      fetcher,
      siteTools: {
        hasKey: async () => true,
        resolve: async () => ({
          apiKey: "site-key",
          baseUrl: "https://site.example.test/v1/tools",
          signal: key.signal
        })
      }
    });
    await service.saveSettings({
      ...settingsInput("official-site"),
      sitePriceVersion: "r1"
    });
    await service.speakStream(
      { requestId: "rotate", text: `第一句话。${"后".repeat(80)}。` },
      7
    );
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    key.abort();
    await vi.waitFor(() =>
      expect(kinds(events)).toEqual(["tts-start", "tts-error"])
    );
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(events.at(-1)).toMatchObject({
      cancelled: true,
      message: expect.stringContaining("Key 已变更")
    });
  });

  it("stops on a site price change before sending more text and redacts the response", async () => {
    const fetcher = vi
      .fn<VoiceFetcher>()
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2])))
      .mockResolvedValueOnce(
        Response.json(
          { error: { code: "price_changed", message: "private-text" } },
          { status: 409 }
        )
      );
    const { service, events } = await setup({
      activeProfileId: "deepseek-api",
      fetcher,
      siteTools: {
        hasKey: async () => true,
        resolve: async () => ({
          apiKey: "site-key",
          baseUrl: "https://site.example.test/v1/tools",
          signal: new AbortController().signal
        })
      }
    });
    await service.saveSettings({
      ...settingsInput("official-site"),
      sitePriceVersion: "r1"
    });
    const result = await service.speakStream(
      { requestId: "price", text: `第一句。${"后".repeat(550)}。` },
      7
    );
    expect(result.totalSegments).toBeGreaterThan(2);
    await vi.waitFor(() => expect(kinds(events)).toContain("tts-error"));
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(events.at(-1)).toMatchObject({
      message: expect.stringContaining("重新确认")
    });
    expect(JSON.stringify(events)).not.toContain("private-text");
  });

  it("synthesizes at natural speed and tags each chunk with its source paragraph", async () => {
    const fetcher = vi
      .fn<VoiceFetcher>()
      .mockImplementation(
        async () => new Response(new Uint8Array([10, 0, 20, 0]))
      );
    const { service, events } = await setup({
      activeProfileId: "openai-compatible",
      fetcher
    });
    const text = "**一**。\n\n二。";
    await service.speakStream({ requestId: "rate", text, speed: 2 }, 7);
    await vi.waitFor(() => expect(kinds(events)).toContain("tts-done"));
    expect(
      fetcher.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).speed)
    ).toEqual([1, 1]);
    expect(
      events.filter((e) => e.kind === "tts-chunk").map((e) => e.paragraphStart)
    ).toEqual([0, text.indexOf("二")]);
  });

  it("streams cloud chunks in order and reports completion", async () => {
    const fetcher = vi.fn<VoiceFetcher>().mockImplementation(async () =>
      sseResponse([
        JSON.stringify({
          choices: [
            {
              delta: {
                audio: { data: Buffer.from([1, 2]).toString("base64") }
              }
            }
          ]
        })
      ])
    );
    const { service, events } = await setup({
      activeProfileId: "mimo-api",
      fetcher
    });
    const text = `第一句话。${"后".repeat(80)}。`;
    const result = await service.speakStream(
      { requestId: "tts_test", text },
      7
    );
    expect(result).toEqual({ requestId: "tts_test", totalSegments: 2 });
    await vi.waitFor(() => expect(kinds(events)).toContain("tts-done"));
    expect(kinds(events)).toEqual([
      "tts-start",
      "tts-chunk",
      "tts-segment-done",
      "tts-chunk",
      "tts-segment-done",
      "tts-done"
    ]);
    const start = events[0] as Extract<
      VoiceTtsStreamEvent,
      { kind: "tts-start" }
    >;
    expect(start.totalSegments).toBe(2);
    expect(fetcher).toHaveBeenCalledTimes(2);
    const chunks = events.filter(
      (event): event is Extract<VoiceTtsStreamEvent, { kind: "tts-chunk" }> =>
        event.kind === "tts-chunk"
    );
    expect(chunks.map((chunk) => chunk.segmentIndex)).toEqual([0, 1]);
    expect(Buffer.from(chunks[0]!.pcm16Base64, "base64")).toEqual(
      Buffer.from([1, 2])
    );
  });

  it("resumes MiMo at the failed segment without resending previous text", async () => {
    const audio = () =>
      sseResponse([
        JSON.stringify({ choices: [{ delta: { audio: { data: "AQI=" } } }] }),
        "[DONE]"
      ]);
    const fetcher = vi
      .fn<VoiceFetcher>()
      .mockResolvedValueOnce(audio())
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(audio());
    const { service, events } = await setup({
      activeProfileId: "mimo-token-plan",
      fetcher
    });
    const second = "后".repeat(80) + "。";
    const text = "第一句话。" + second;
    await service.speakStream({ requestId: "initial", text }, 7);
    await vi.waitFor(() => expect(kinds(events)).toContain("tts-error"));
    expect(kinds(events)).toEqual([
      "tts-start",
      "tts-chunk",
      "tts-segment-done",
      "tts-error"
    ]);
    const result = await service.speakStream(
      { requestId: "resume", text, startSegmentIndex: 1 },
      7
    );
    expect(result.totalSegments).toBe(2);
    await vi.waitFor(() => expect(kinds(events)).toContain("tts-done"));
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(JSON.parse(String(fetcher.mock.calls[2]![1]?.body))).toMatchObject({
      messages: [{ content: second }]
    });
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: "tts-chunk",
        requestId: "resume",
        segmentIndex: 1,
        totalSegments: 2
      })
    );
    await expect(
      service.speakStream(
        { requestId: "invalid", text, startSegmentIndex: 2 },
        7
      )
    ).rejects.toThrow(/朗读位置/u);
  });

  it("starts local lookahead at the requested segment", async () => {
    const manager = localManager();
    const { service, events } = await setup({
      activeProfileId: "local-kokoro",
      localManager: manager
    });
    const text = "字".repeat(520) + "最后一段";
    await service.speakStream(
      { requestId: "local_resume", text, startSegmentIndex: 2 },
      11
    );
    await vi.waitFor(() => expect(kinds(events)).toContain("tts-done"));
    expect(manager.synthesizeSegment).toHaveBeenCalledTimes(1);
    expect(manager.synthesizeSegment).toHaveBeenCalledWith(
      expect.objectContaining({ text: "最后一段" })
    );
    expect(events[1]).toMatchObject({
      kind: "tts-chunk",
      segmentIndex: 2,
      totalSegments: 3
    });
  });

  it("emits a clean error event when the provider rejects", async () => {
    const fetcher = vi
      .fn<VoiceFetcher>()
      .mockResolvedValue(new Response("secret", { status: 401 }));
    const { service, events } = await setup({
      activeProfileId: "aliyun-api",
      fetcher
    });
    await service.speakStream({ requestId: "tts_error", text: "正文。" }, 7);
    await vi.waitFor(() => expect(kinds(events)).toContain("tts-error"));
    const error = events.find(
      (event): event is Extract<VoiceTtsStreamEvent, { kind: "tts-error" }> =>
        event.kind === "tts-error"
    )!;
    expect(error.message).toMatch(/鉴权失败/u);
    expect(error.message).not.toContain("secret");
    expect(kinds(events)).not.toContain("tts-done");
  });

  it("cancels the in-flight request for an owner", async () => {
    let aborted: AbortSignal | undefined;
    const fetcher = vi.fn<VoiceFetcher>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          aborted = init?.signal ?? undefined;
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          );
        })
    );
    const { service, events } = await setup({
      activeProfileId: "mimo-api",
      fetcher
    });
    await service.speakStream({ requestId: "tts_cancel", text: "正文。" }, 9);
    await vi.waitFor(() => expect(kinds(events)).toContain("tts-start"));
    expect(service.cancel("tts_cancel", 9)).toBe(true);
    expect(aborted?.aborted).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(kinds(events)).not.toContain("tts-done");
    expect(kinds(events)).not.toContain("tts-error");
    expect(service.cancel("tts_cancel", 9)).toBe(false);
  });

  it("cancels a previous playback when the same owner starts another", async () => {
    const fetcher = vi.fn<VoiceFetcher>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          );
        })
    );
    const { service, events } = await setup({
      activeProfileId: "mimo-api",
      fetcher
    });
    await service.speakStream({ requestId: "tts_first", text: "第一段。" }, 3);
    await vi.waitFor(() => expect(kinds(events)).toContain("tts-start"));
    await service.speakStream({ requestId: "tts_second", text: "第二段。" }, 3);
    expect(service.cancel("tts_first", 3)).toBe(false);
    expect(service.cancel("tts_second", 3)).toBe(true);
  });

  it("pipelines local Kokoro synthesis with one-segment lookahead", async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const calls: string[] = [];
    const synth = vi.fn(async ({ text }: { text: string }) => {
      calls.push(text);
      if (text === "第一句话。") await firstGate;
      return { pcm: Buffer.alloc(40 * 1024, 1), sampleRate: 24_000 };
    });
    const { service, events } = await setup({
      activeProfileId: "local-kokoro",
      localManager: localManager({ synthesizeSegment: synth })
    });
    const text = `第一句话。${"后".repeat(94)}。${"续".repeat(99)}。`;
    const result = await service.speakStream(
      { requestId: "tts_local", text },
      11
    );
    expect(result.totalSegments).toBe(3);
    await vi.waitFor(() => expect(synth).toHaveBeenCalledTimes(2));
    expect(calls[0]).toBe("第一句话。");
    expect(calls).toHaveLength(2);
    releaseFirst();
    await vi.waitFor(() => expect(kinds(events)).toContain("tts-done"));
    expect(calls).toHaveLength(3);
    expect(kinds(events)).toEqual([
      "tts-start",
      "tts-chunk",
      "tts-chunk",
      "tts-segment-done",
      "tts-chunk",
      "tts-chunk",
      "tts-segment-done",
      "tts-chunk",
      "tts-chunk",
      "tts-segment-done",
      "tts-done"
    ]);
    expect(synth).toHaveBeenCalledTimes(3);
  });

  it("broadcasts local install, cancel, uninstall and directory status", async () => {
    const manager = localManager();
    const { service, events } = await setup({
      activeProfileId: "local-kokoro",
      localManager: manager,
      chooseDirectory: async () => "/tmp/custom-tts"
    });
    await service.installLocal(undefined, 5);
    expect(manager.install).toHaveBeenCalledWith(
      { mirrorBaseUrl: "", customDir: "" },
      expect.any(Function)
    );
    expect(events.some((event) => event.kind === "local-status")).toBe(true);

    await service.cancelLocalInstall(5);
    await service.uninstallLocal(5);
    const chosen = await service.chooseLocalDirectory(5);
    expect(chosen).toEqual(status());
    expect((await service.getSettings()).localCustomDir).toBe(
      "/tmp/custom-tts"
    );
    expect(
      events.filter(
        (
          event
        ): event is Extract<VoiceTtsStreamEvent, { kind: "local-status" }> =>
          event.kind === "local-status"
      ).length
    ).toBeGreaterThanOrEqual(4);
  });

  it("streams DeepSeek binary PCM segments in order through VoiceTtsService", async () => {
    const pcm = Buffer.from([10, 0, 20, 0, 30, 0]);
    const fetcher = vi.fn<VoiceFetcher>().mockImplementation(async () => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(pcm);
          controller.close();
        }
      });
      return new Response(body, { status: 200 });
    });
    const { service, events } = await setup({
      activeProfileId: "deepseek-api",
      fetcher
    });
    const result = await service.speakStream(
      { requestId: "tts_deepseek", text: "你好，DeepSeek。" },
      7
    );
    expect(result).toEqual({ requestId: "tts_deepseek", totalSegments: 1 });
    await vi.waitFor(() => expect(kinds(events)).toContain("tts-done"));
    expect(kinds(events)).toEqual([
      "tts-start",
      "tts-chunk",
      "tts-segment-done",
      "tts-done"
    ]);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("https://api.deepseek.com/v1/tools/tts");
    expect(JSON.parse(String(init?.body))).toEqual({
      text: "你好，DeepSeek。",
      voice_id: "stella",
      format: "pcm",
      filter_markdown: true
    });
    const chunk = events.find(
      (event): event is Extract<VoiceTtsStreamEvent, { kind: "tts-chunk" }> =>
        event.kind === "tts-chunk"
    )!;
    expect(Buffer.from(chunk.pcm16Base64, "base64")).toEqual(pcm);
  });

  it("never sends multi-line hidden Markdown to cloud TTS and keeps source paragraph offsets", async () => {
    const fetcher = vi
      .fn<VoiceFetcher>()
      .mockImplementation(
        async () => new Response(new Uint8Array([10, 0, 20, 0]))
      );
    const { service, events } = await setup({
      activeProfileId: "deepseek-api",
      fetcher
    });
    const p1 = "第一段。\n";
    const hidden =
      "<!--\n绝密注释\n-->\n![跨行\n图注](https://example.test/secret.png)\n";
    const link = "[可见链接](\nhttps://example.test/secret-link\n)\n";
    const p2 = "最后一段。";
    const text = p1 + hidden + link + p2;

    await service.speakStream({ requestId: "tts_md", text }, 7);
    await vi.waitFor(() => expect(kinds(events)).toContain("tts-done"));

    const sentTexts = fetcher.mock.calls.map(
      ([, init]) => (JSON.parse(String(init?.body)) as { text: string }).text
    );
    expect(sentTexts).toEqual(["第一段。", "可见链接", "最后一段。"]);
    expect(sentTexts.join(" ")).not.toContain("绝密注释");
    expect(sentTexts.join(" ")).not.toContain("图注");
    expect(sentTexts.join(" ")).not.toContain("example.test");
    expect(
      events
        .filter(
          (
            event
          ): event is Extract<VoiceTtsStreamEvent, { kind: "tts-chunk" }> =>
            event.kind === "tts-chunk"
        )
        .map((event) => event.paragraphStart)
    ).toEqual([
      0,
      p1.length + hidden.length,
      p1.length + hidden.length + link.length
    ]);
  });

  it("pauses cloud synthesis on setPaused(true) and resumes on setPaused(false)", async () => {
    const fetcher = vi
      .fn<VoiceFetcher>()
      .mockImplementation(
        async () => new Response(new Uint8Array([10, 0, 20, 0]))
      );
    const text = "第一段。\n第二段。\n第三段。";
    let pausedOnce = false;
    const gatedEvents: VoiceTtsStreamEvent[] = [];
    const root = await mkdtemp(join(tmpdir(), "deepwrite-tts-pause-"));
    roots.push(root);
    const gated = new VoiceTtsService(root, {
      secureStorage: testSecureStorage,
      fetcher,
      localManager: localManager(),
      emitEvent: (ownerId, event) => {
        gatedEvents.push(event);
        if (event.kind === "tts-segment-done" && !pausedOnce) {
          pausedOnce = true;
          gated.setPaused(event.requestId, true, ownerId);
        }
      }
    });
    await gated.saveSettings(settingsInput("deepseek-api"));

    const result = await gated.speakStream({ requestId: "tts_pause", text }, 7);
    expect(result.totalSegments).toBe(3);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(kinds(gatedEvents)).not.toContain("tts-done");

    expect(gated.setPaused("tts_pause", false, 7)).toBe(true);
    await vi.waitFor(() => expect(kinds(gatedEvents)).toContain("tts-done"));
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("wakes and cleans up a paused cloud session immediately on cancel, new stream, or key rotation", async () => {
    const makeService = async (
      fetcher: VoiceFetcher,
      siteTools?: SiteToolAccess
    ) => {
      const root = await mkdtemp(join(tmpdir(), "deepwrite-tts-wake-"));
      roots.push(root);
      const events: VoiceTtsStreamEvent[] = [];
      let pausedOnce = false;
      const service = new VoiceTtsService(root, {
        secureStorage: testSecureStorage,
        ...(siteTools ? { siteTools } : {}),
        fetcher,
        localManager: localManager(),
        emitEvent: (ownerId, event) => {
          events.push(event);
          if (event.kind === "tts-segment-done" && !pausedOnce) {
            pausedOnce = true;
            service.setPaused(event.requestId, true, ownerId);
          }
        }
      });
      return { service, events };
    };

    // 1. Cancel wakes paused session and cleans up without done/error.
    const fetcher1 = vi
      .fn<VoiceFetcher>()
      .mockImplementation(async () => new Response(new Uint8Array([1, 2])));
    const case1 = await makeService(fetcher1);
    await case1.service.saveSettings(settingsInput("deepseek-api"));
    await case1.service.speakStream(
      { requestId: "pause_cancel", text: "一。\n二。\n三。" },
      7
    );
    await vi.waitFor(() =>
      expect(kinds(case1.events)).toContain("tts-segment-done")
    );
    expect(case1.service.cancel("pause_cancel", 7)).toBe(true);
    await vi.waitFor(() =>
      expect(case1.service.setPaused("pause_cancel", false, 7)).toBe(false)
    );
    expect(fetcher1).toHaveBeenCalledTimes(1);
    expect(kinds(case1.events)).not.toContain("tts-done");
    expect(kinds(case1.events)).not.toContain("tts-error");

    // 2. Starting a new stream for the same owner wakes/cancels the paused one.
    const fetcher2 = vi
      .fn<VoiceFetcher>()
      .mockImplementation(async () => new Response(new Uint8Array([1, 2])));
    const case2 = await makeService(fetcher2);
    await case2.service.saveSettings(settingsInput("deepseek-api"));
    await case2.service.speakStream(
      { requestId: "pause_old", text: "旧一。\n旧二。" },
      7
    );
    await vi.waitFor(() =>
      expect(kinds(case2.events)).toContain("tts-segment-done")
    );
    await case2.service.speakStream(
      { requestId: "pause_new", text: "新一。" },
      7
    );
    await vi.waitFor(() =>
      expect(
        case2.events.some(
          (e) => e.kind === "tts-done" && e.requestId === "pause_new"
        )
      ).toBe(true)
    );
    expect(case2.service.cancel("pause_old", 7)).toBe(false);

    // 3. Site key rotation while paused wakes immediately with cancelled error.
    const key = new AbortController();
    const fetcher3 = vi
      .fn<VoiceFetcher>()
      .mockImplementation(async () => new Response(new Uint8Array([1, 2])));
    const case3 = await makeService(fetcher3, {
      hasKey: async () => true,
      resolve: async () => ({
        apiKey: "site-key",
        baseUrl: "https://site.example.test/v1/tools",
        signal: key.signal
      })
    });
    await case3.service.saveSettings({
      ...settingsInput("official-site"),
      sitePriceVersion: "r1"
    });
    await case3.service.speakStream(
      { requestId: "pause_rotate", text: "一。\n二。" },
      7
    );
    await vi.waitFor(() =>
      expect(kinds(case3.events)).toContain("tts-segment-done")
    );
    key.abort();
    await vi.waitFor(() =>
      expect(case3.events.at(-1)).toMatchObject({
        kind: "tts-error",
        cancelled: true
      })
    );
    expect(fetcher3).toHaveBeenCalledTimes(1);
  });

  it("halts local Kokoro synthesis lookahead while paused and resumes or cancels cleanly", async () => {
    const synth = vi.fn(async () => ({
      pcm: Buffer.alloc(64, 1),
      sampleRate: 24_000
    }));
    const root = await mkdtemp(join(tmpdir(), "deepwrite-tts-local-pause-"));
    roots.push(root);
    const events: VoiceTtsStreamEvent[] = [];
    let pausedOnce = false;
    const service = new VoiceTtsService(root, {
      secureStorage: testSecureStorage,
      fetcher: vi.fn<VoiceFetcher>(),
      localManager: localManager({ synthesizeSegment: synth }),
      emitEvent: (ownerId, event) => {
        events.push(event);
        if (event.kind === "tts-segment-done" && !pausedOnce) {
          pausedOnce = true;
          service.setPaused(event.requestId, true, ownerId);
        }
      }
    });
    await service.saveSettings(settingsInput("local-kokoro"));

    await service.speakStream(
      { requestId: "local_pause", text: "一。\n二。\n三。\n四。" },
      11
    );
    await vi.waitFor(() => expect(kinds(events)).toContain("tts-segment-done"));
    await new Promise((resolve) => setTimeout(resolve, 30));
    // Segment 0 + at most its 1-segment lookahead (segment 1); segments 2 & 3 must NOT synthesize.
    expect(synth.mock.calls.length).toBeLessThanOrEqual(2);
    expect(events.filter((e) => e.kind === "tts-segment-done").length).toBe(1);

    expect(service.setPaused("local_pause", false, 11)).toBe(true);
    await vi.waitFor(() => expect(kinds(events)).toContain("tts-done"));
    expect(synth).toHaveBeenCalledTimes(4);

    // Also verify cancel wakes a paused local session immediately and aborts lookahead.
    const signals: AbortSignal[] = [];
    const synthCancel = vi.fn(
      async ({ signal }: { text: string; signal: AbortSignal }) => {
        signals.push(signal);
        return { pcm: Buffer.alloc(64, 1), sampleRate: 24_000 };
      }
    );
    const cancelEvents: VoiceTtsStreamEvent[] = [];
    let pausedCancel = false;
    const cancelRoot = await mkdtemp(
      join(tmpdir(), "deepwrite-tts-local-cancel-")
    );
    roots.push(cancelRoot);
    const cancelService = new VoiceTtsService(cancelRoot, {
      secureStorage: testSecureStorage,
      fetcher: vi.fn<VoiceFetcher>(),
      localManager: localManager({ synthesizeSegment: synthCancel }),
      emitEvent: (ownerId, event) => {
        cancelEvents.push(event);
        if (event.kind === "tts-segment-done" && !pausedCancel) {
          pausedCancel = true;
          cancelService.setPaused(event.requestId, true, ownerId);
        }
      }
    });
    await cancelService.saveSettings(settingsInput("local-kokoro"));
    await cancelService.speakStream(
      { requestId: "local_pause_cancel", text: "一。\n二。\n三。\n四。" },
      12
    );
    await vi.waitFor(() =>
      expect(kinds(cancelEvents)).toContain("tts-segment-done")
    );
    expect(cancelService.cancel("local_pause_cancel", 12)).toBe(true);
    await vi.waitFor(() =>
      expect(cancelService.setPaused("local_pause_cancel", false, 12)).toBe(
        false
      )
    );
    expect(signals.every((s) => s.aborted)).toBe(true);
    expect(kinds(cancelEvents)).not.toContain("tts-done");
    expect(kinds(cancelEvents)).not.toContain("tts-error");
  });
});
