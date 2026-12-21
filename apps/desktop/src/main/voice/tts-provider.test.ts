import { describe, expect, it, vi } from "vitest";
import type { VoiceTtsProfileId } from "@deepwrite/contracts";
import {
  extractPcm16FromWavOrRaw,
  streamCloudTtsSegment,
  type TtsCloudProviderConfig
} from "./tts-provider";
import type { VoiceFetcher } from "./voice-provider";

function wavBuffer(pcm: Buffer, sampleRate = 24_000): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function streamResponse(chunks: Uint8Array[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    }
  });
  return new Response(body, { status: 200 });
}

function sseResponse(events: string[]): Response {
  const encoder = new TextEncoder();
  return streamResponse(
    events.map((event) => encoder.encode(`data: ${event}\n\n`))
  );
}

function config(
  id: VoiceTtsProfileId,
  overrides: Partial<TtsCloudProviderConfig> = {}
): TtsCloudProviderConfig {
  return {
    id,
    baseUrl: "https://tts.example.test/v1",
    model: "test-model",
    apiKey: "invalid-test-key",
    ...overrides
  };
}

const PCM_A = Buffer.from([1, 0, 2, 0, 3, 0]);
const PCM_B = Buffer.from([4, 0, 5, 0, 6, 0, 7, 0]);

describe("extractPcm16FromWavOrRaw", () => {
  it("returns raw PCM unchanged", () => {
    expect(extractPcm16FromWavOrRaw(PCM_A, 16_000)).toEqual({
      pcm: PCM_A,
      sampleRate: 16_000
    });
  });

  it("unwraps RIFF/WAVE and reads the sample rate", () => {
    const wav = wavBuffer(PCM_A, 22_050);
    const extracted = extractPcm16FromWavOrRaw(wav);
    expect(extracted.sampleRate).toBe(22_050);
    expect(extracted.pcm.equals(PCM_A)).toBe(true);
  });
});

describe("streamCloudTtsSegment", () => {
  it("streams MiMo SSE audio chunks and strips a WAV header", async () => {
    const fetcher = vi.fn<VoiceFetcher>().mockResolvedValue(
      sseResponse([
        JSON.stringify({
          choices: [
            {
              delta: {
                audio: { data: wavBuffer(PCM_A, 24_000).toString("base64") }
              }
            }
          ]
        }),
        JSON.stringify({
          choices: [{ delta: { audio: { data: PCM_B.toString("base64") } } }]
        }),
        "[DONE]"
      ])
    );
    const onChunk = vi.fn();
    await streamCloudTtsSegment({
      config: config("mimo-api"),
      text: "你好。",
      voice: "mimo_default",
      speed: 1,
      signal: new AbortController().signal,
      fetcher,
      onChunk
    });
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("https://tts.example.test/v1/chat/completions");
    expect(init).toMatchObject({
      method: "POST",
      headers: { Authorization: "Bearer invalid-test-key" }
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      model: "test-model",
      messages: [{ role: "assistant", content: "你好。" }],
      audio: { format: "pcm16", voice: "mimo_default" },
      stream: true
    });
    expect(onChunk).toHaveBeenCalledTimes(2);
    expect((onChunk.mock.calls[0]![0] as Buffer).equals(PCM_A)).toBe(true);
    expect((onChunk.mock.calls[1]![0] as Buffer).equals(PCM_B)).toBe(true);
    expect(onChunk.mock.calls[1]![1]).toBe(24_000);
  });

  it("uses DashScope streaming for Aliyun and skips empty audio chunks", async () => {
    const fetcher = vi.fn<VoiceFetcher>().mockResolvedValue(
      sseResponse([
        JSON.stringify({
          output: { audio: { data: PCM_A.toString("base64") } }
        }),
        JSON.stringify({ output: { audio: { data: "" } } }),
        JSON.stringify({
          output: { audio: { data: PCM_B.toString("base64") } }
        })
      ])
    );
    const onChunk = vi.fn();
    await streamCloudTtsSegment({
      config: config("aliyun-token-plan", {
        baseUrl: "https://dashscope.example.test/compatible-mode/v1"
      }),
      text: "你好。",
      voice: "Cherry",
      speed: 1,
      signal: new AbortController().signal,
      fetcher,
      onChunk
    });
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(
      "https://dashscope.example.test/api/v1/services/aigc/multimodal-generation/generation"
    );
    expect(init?.headers).toMatchObject({ "X-DashScope-SSE": "enable" });
    expect(JSON.parse(String(init?.body))).toEqual({
      model: "test-model",
      input: { text: "你好。", voice: "Cherry", language_type: "Auto" }
    });
    expect(onChunk).toHaveBeenCalledTimes(2);
  });

  it("streams OpenAI-compatible binary PCM with odd-byte alignment", async () => {
    const wav = wavBuffer(PCM_A.subarray(0, 3), 16_000);
    const first = Uint8Array.from([...wav, ...PCM_A.subarray(3, 6)]);
    const second = Uint8Array.from(PCM_B.subarray(0, 3));
    const third = Uint8Array.from(PCM_B.subarray(3));
    const fetcher = vi
      .fn<VoiceFetcher>()
      .mockResolvedValue(streamResponse([first, second, third]));
    const onChunk = vi.fn();
    await streamCloudTtsSegment({
      config: config("openai-compatible", {
        baseUrl: "http://127.0.0.1:8880/v1",
        apiKey: ""
      }),
      text: "你好。",
      voice: "alloy",
      speed: 1.5,
      signal: new AbortController().signal,
      fetcher,
      onChunk
    });
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:8880/v1/audio/speech");
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      undefined
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      model: "test-model",
      input: "你好。",
      voice: "alloy",
      response_format: "pcm",
      speed: 1.5
    });
    const emitted = onChunk.mock.calls.flatMap((call) => call[0] as Buffer);
    expect(emitted.every((chunk) => chunk.length % 2 === 0)).toBe(true);
    expect(Buffer.concat(emitted).equals(Buffer.concat([PCM_A, PCM_B]))).toBe(
      true
    );
    expect(onChunk.mock.calls.every((call) => call[1] === 16_000)).toBe(true);
  });

  it("maps provider statuses to friendly messages without leaking URLs", async () => {
    for (const [status, message] of [
      [401, /鉴权失败/u],
      [403, /鉴权失败/u],
      [429, /额度不足/u],
      [400, /不接受当前配置/u],
      [404, /不接受当前配置/u],
      [503, /暂时不可用/u]
    ] as const) {
      const fetcher = vi
        .fn<VoiceFetcher>()
        .mockResolvedValue(new Response("secret provider body", { status }));
      await expect(
        streamCloudTtsSegment({
          config: config("mimo-api"),
          text: "你好。",
          voice: "mimo_default",
          speed: 1,
          signal: new AbortController().signal,
          fetcher,
          onChunk: vi.fn()
        })
      ).rejects.toThrow(message);
    }
  });

  it("rejects network failures and empty or malformed streams", async () => {
    const network = vi
      .fn<VoiceFetcher>()
      .mockRejectedValue(new Error("connect ECONNREFUSED secret"));
    await expect(
      streamCloudTtsSegment({
        config: config("mimo-api"),
        text: "你好。",
        voice: "mimo_default",
        speed: 1,
        signal: new AbortController().signal,
        fetcher: network,
        onChunk: vi.fn()
      })
    ).rejects.toThrow(/无法连接朗读服务/u);

    const empty = vi
      .fn<VoiceFetcher>()
      .mockResolvedValue(sseResponse(["[DONE]"]));
    await expect(
      streamCloudTtsSegment({
        config: config("mimo-api"),
        text: "你好。",
        voice: "mimo_default",
        speed: 1,
        signal: new AbortController().signal,
        fetcher: empty,
        onChunk: vi.fn()
      })
    ).rejects.toThrow(/没有返回音频/u);

    const malformed = vi
      .fn<VoiceFetcher>()
      .mockResolvedValue(sseResponse(["not-json"]));
    await expect(
      streamCloudTtsSegment({
        config: config("mimo-api"),
        text: "你好。",
        voice: "mimo_default",
        speed: 1,
        signal: new AbortController().signal,
        fetcher: malformed,
        onChunk: vi.fn()
      })
    ).rejects.toThrow(/格式无效/u);
  });

  it.each([
    "https://api.deepseek.com",
    "https://api.deepseek.com/",
    "https://api.deepseek.com/v1",
    "https://api.deepseek.com/v1/tools/tts"
  ])(
    "streams DeepSeek binary PCM from %s with odd-byte alignment and no model or speed",
    async (baseUrl) => {
      const first = Uint8Array.from(PCM_A.subarray(0, 3));
      const second = Uint8Array.from([
        ...PCM_A.subarray(3),
        ...PCM_B.subarray(0, 3)
      ]);
      const third = Uint8Array.from(PCM_B.subarray(3));
      const fetcher = vi
        .fn<VoiceFetcher>()
        .mockResolvedValue(streamResponse([first, second, third]));
      const onChunk = vi.fn();
      await streamCloudTtsSegment({
        config: config("deepseek-api", { baseUrl, model: "deepseek-tts" }),
        text: "深度求索朗读。",
        voice: "tide",
        speed: 1.5,
        signal: new AbortController().signal,
        fetcher,
        onChunk
      });
      const [url, init] = fetcher.mock.calls[0]!;
      expect(url).toBe("https://api.deepseek.com/v1/tools/tts");
      expect(init).toMatchObject({
        method: "POST",
        headers: {
          Authorization: "Bearer invalid-test-key",
          "Content-Type": "application/json"
        }
      });
      const parsedBody = JSON.parse(String(init?.body)) as Record<
        string,
        unknown
      >;
      expect(parsedBody).toEqual({
        text: "深度求索朗读。",
        voice_id: "tide",
        format: "pcm",
        filter_markdown: true
      });
      expect(parsedBody).not.toHaveProperty("model");
      expect(parsedBody).not.toHaveProperty("speed");
      const emitted = onChunk.mock.calls.flatMap((call) => call[0] as Buffer);
      expect(emitted.every((chunk) => chunk.length % 2 === 0)).toBe(true);
      expect(Buffer.concat(emitted).equals(Buffer.concat([PCM_A, PCM_B]))).toBe(
        true
      );
      expect(onChunk.mock.calls.every((call) => call[1] === 24_000)).toBe(true);
    }
  );

  it("defaults empty DeepSeek voice to stella and unwraps RIFF/WAVE fallback", async () => {
    const wav = wavBuffer(PCM_A, 24_000);
    const fetcher = vi
      .fn<VoiceFetcher>()
      .mockResolvedValue(streamResponse([wav, PCM_B]));
    const onChunk = vi.fn();
    await streamCloudTtsSegment({
      config: config("deepseek-api", { baseUrl: "https://api.deepseek.com" }),
      text: "默认音色。",
      voice: "   ",
      speed: 1,
      signal: new AbortController().signal,
      fetcher,
      onChunk
    });
    expect(JSON.parse(String(fetcher.mock.calls[0]![1]?.body))).toEqual({
      text: "默认音色。",
      voice_id: "stella",
      format: "pcm",
      filter_markdown: true
    });
    const emitted = onChunk.mock.calls.flatMap((call) => call[0] as Buffer);
    expect(Buffer.concat(emitted).equals(Buffer.concat([PCM_A, PCM_B]))).toBe(
      true
    );
  });

  it("rejects empty DeepSeek streams and mid-stream drops", async () => {
    const emptyFetcher = vi
      .fn<VoiceFetcher>()
      .mockResolvedValue(streamResponse([]));
    await expect(
      streamCloudTtsSegment({
        config: config("deepseek-api", { baseUrl: "https://api.deepseek.com" }),
        text: "你好。",
        voice: "stella",
        speed: 1,
        signal: new AbortController().signal,
        fetcher: emptyFetcher,
        onChunk: vi.fn()
      })
    ).rejects.toThrow(/没有返回音频/u);

    const brokenBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(PCM_A);
        controller.error(new Error("socket closed invalid-test-key"));
      }
    });
    const brokenFetcher = vi
      .fn<VoiceFetcher>()
      .mockResolvedValue(new Response(brokenBody, { status: 200 }));
    const rejection = streamCloudTtsSegment({
      config: config("deepseek-api", { baseUrl: "https://api.deepseek.com" }),
      text: "你好。",
      voice: "stella",
      speed: 1,
      signal: new AbortController().signal,
      fetcher: brokenFetcher,
      onChunk: vi.fn()
    });
    await expect(rejection).rejects.toThrow(/无法连接朗读服务/u);
    await expect(rejection).rejects.not.toThrow("invalid-test-key");
  });

  it.each([
    [400, /无法朗读或未通过内容审核/u],
    [401, /鉴权失败/u],
    [403, /鉴权失败/u],
    [429, /并发上限/u],
    [503, /繁忙或处理超时/u],
    [504, /繁忙或处理超时/u]
  ] as const)(
    "maps DeepSeek TTS HTTP %s without leaking response bodies or keys",
    async (status, message) => {
      const fetcher = vi
        .fn<VoiceFetcher>()
        .mockResolvedValue(
          new Response("invalid-test-key https://api.deepseek.com", { status })
        );
      const rejection = streamCloudTtsSegment({
        config: config("deepseek-api", { baseUrl: "https://api.deepseek.com" }),
        text: "你好。",
        voice: "stella",
        speed: 1,
        signal: new AbortController().signal,
        fetcher,
        onChunk: vi.fn()
      });
      await expect(rejection).rejects.toThrow(message);
      await expect(rejection).rejects.not.toThrow("invalid-test-key");
      await expect(rejection).rejects.not.toThrow("https://api.deepseek.com");
    }
  );
});
