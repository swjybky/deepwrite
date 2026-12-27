import type { VoiceTtsProfileId } from "@deepwrite/contracts";
import type { VoiceFetcher } from "./voice-provider";
import { siteVoiceError, siteVoiceHeaders } from "./site-voice";

export interface TtsCloudProviderConfig {
  id: VoiceTtsProfileId;
  baseUrl: string;
  model: string;
  apiKey: string;
  site?: { version: string; groupId: string };
}

export interface StreamCloudTtsSegmentOptions {
  config: TtsCloudProviderConfig;
  text: string;
  voice: string;
  speed: number;
  signal: AbortSignal;
  fetcher: VoiceFetcher;
  onChunk: (pcm: Buffer, sampleRate: number) => void;
}

class TtsProviderError extends Error {}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function baseUrl(value: string): string {
  return value.replace(/\/+$/u, "");
}

function startsWithRiff(buffer: Buffer): boolean {
  return buffer.length >= 4 && buffer.toString("latin1", 0, 4) === "RIFF";
}

function findWavDataChunk(
  buffer: Buffer
): { offset: number; sampleRate: number } | undefined {
  if (
    buffer.length < 12 ||
    buffer.toString("latin1", 0, 4) !== "RIFF" ||
    buffer.toString("latin1", 8, 12) !== "WAVE"
  )
    return undefined;
  let sampleRate = 24_000;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("latin1", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (id === "fmt " && start + 8 <= buffer.length) {
      const parsed = buffer.readUInt32LE(start + 4);
      if (parsed > 0) sampleRate = parsed;
    }
    if (id === "data") return { offset: start, sampleRate };
    const next = start + size + (size % 2);
    if (next <= offset || next > buffer.length) return undefined;
    offset = next;
  }
  return undefined;
}

/** Return PCM16 payload and sample rate, unwrapping a RIFF/WAVE container. */
export function extractPcm16FromWavOrRaw(
  buffer: Buffer,
  defaultSampleRate = 24_000
): { pcm: Buffer; sampleRate: number } {
  if (
    buffer.length < 12 ||
    buffer.toString("latin1", 0, 4) !== "RIFF" ||
    buffer.toString("latin1", 8, 12) !== "WAVE"
  ) {
    return { pcm: buffer, sampleRate: defaultSampleRate };
  }
  let sampleRate = defaultSampleRate;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("latin1", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (id === "fmt " && start + 8 <= buffer.length) {
      const parsed = buffer.readUInt32LE(start + 4);
      if (parsed > 0) sampleRate = parsed;
    }
    if (id === "data") {
      const end = Math.min(start + size, buffer.length);
      return { pcm: buffer.subarray(start, end), sampleRate };
    }
    const next = start + size + (size % 2);
    if (next <= offset || next > buffer.length) break;
    offset = next;
  }
  return { pcm: Buffer.alloc(0), sampleRate };
}

function statusError(status: number): TtsProviderError {
  if (status === 401 || status === 403) {
    return new TtsProviderError(
      "朗读服务鉴权失败，请检查 API Key 和接入方式。"
    );
  }
  if (status === 429) {
    return new TtsProviderError("朗读服务额度不足或请求过于频繁，请稍后重试。");
  }
  if (status === 400 || status === 404) {
    return new TtsProviderError(
      "朗读服务不接受当前配置，请检查模型、音色和接口地址。"
    );
  }
  return new TtsProviderError(
    `朗读服务暂时不可用（HTTP ${status}），请稍后重试。`
  );
}

async function post(
  fetcher: VoiceFetcher,
  url: string,
  init: RequestInit,
  signal: AbortSignal
): Promise<Response> {
  try {
    return await fetcher(url, { ...init, redirect: "error", signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new TtsProviderError(
      "无法连接朗读服务，请检查网络和接口配置后重试。"
    );
  }
}

async function* readSseData(
  response: Response,
  signal: AbortSignal
): AsyncGenerator<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new TtsProviderError("朗读服务没有返回音频。");
  const decoder = new TextDecoder();
  let buffer = "";
  const emit = function* (line: string) {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (data) yield data;
  };
  try {
    while (true) {
      if (signal.aborted) throw new TtsProviderError("朗读已取消。");
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/u, "");
        buffer = buffer.slice(newline + 1);
        yield* emit(line);
        newline = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) yield* emit(buffer.replace(/\r$/u, ""));
  } finally {
    reader.releaseLock();
  }
}

function audioData(payload: unknown, paths: "mimo" | "aliyun"): string {
  const body = record(payload);
  if (paths === "mimo") {
    const choice = record(
      Array.isArray(body.choices) ? body.choices[0] : undefined
    );
    const data =
      record(record(choice.delta).audio).data ??
      record(record(choice.message).audio).data;
    return typeof data === "string" ? data : "";
  }
  return typeof record(record(body.output).audio).data === "string"
    ? (record(record(body.output).audio).data as string)
    : "";
}

function decodeBase64Audio(value: string): Buffer {
  const base64 = value.replace(/^data:[^,]*,/u, "").replace(/\s+/gu, "");
  if (!base64) return Buffer.alloc(0);
  return Buffer.from(base64, "base64");
}

async function streamSseAudio(
  response: Response,
  signal: AbortSignal,
  kind: "mimo" | "aliyun",
  onChunk: (pcm: Buffer, sampleRate: number) => void
): Promise<void> {
  let first = true;
  let sawAudio = false;
  for await (const data of readSseData(response, signal)) {
    if (data === "[DONE]") break;
    let payload: unknown;
    try {
      payload = JSON.parse(data) as unknown;
    } catch {
      throw new TtsProviderError("朗读服务返回的音频格式无效。");
    }
    const audio = audioData(payload, kind);
    if (!audio) {
      const body = record(payload);
      if (body.error || body.code)
        throw new TtsProviderError("朗读失败，请检查朗读配置或稍后重试。");
      continue;
    }
    let pcm = decodeBase64Audio(audio);
    let sampleRate = 24_000;
    if (first) {
      first = false;
      const extracted = extractPcm16FromWavOrRaw(pcm, 24_000);
      pcm = extracted.pcm;
      sampleRate = extracted.sampleRate;
    }
    sawAudio = true;
    if (pcm.length > 0) onChunk(pcm, sampleRate);
  }
  if (!sawAudio) throw new TtsProviderError("朗读服务没有返回音频。");
}

async function streamMimo(
  options: StreamCloudTtsSegmentOptions
): Promise<void> {
  const { config, text, voice, signal, fetcher, onChunk } = options;
  const response = await post(
    fetcher,
    `${baseUrl(config.baseUrl)}/chat/completions`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: "assistant", content: text }],
        audio: { format: "pcm16", voice: voice || "mimo_default" },
        stream: true
      })
    },
    signal
  );
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw statusError(response.status);
  }
  await streamSseAudio(response, signal, "mimo", onChunk);
}

async function streamAliyun(
  options: StreamCloudTtsSegmentOptions
): Promise<void> {
  const { config, text, voice, signal, fetcher, onChunk } = options;
  const dashscopeBase = baseUrl(config.baseUrl).replace(
    /\/(?:compatible-mode\/v1|api\/v1)$/u,
    ""
  );
  const response = await post(
    fetcher,
    `${dashscopeBase}/api/v1/services/aigc/multimodal-generation/generation`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        "X-DashScope-SSE": "enable"
      },
      body: JSON.stringify({
        model: config.model,
        input: {
          text,
          voice: voice || "Cherry",
          language_type: "Auto"
        }
      })
    },
    signal
  );
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw statusError(response.status);
  }
  await streamSseAudio(response, signal, "aliyun", onChunk);
}

function deepSeekTtsUrl(value: string): string {
  const normalized = baseUrl(value).replace(/\/v1(?:\/tools\/tts)?$/u, "");
  return `${normalized}/v1/tools/tts`;
}

function deepSeekStatusError(status: number): TtsProviderError {
  if (status === 401 || status === 403) {
    return new TtsProviderError("朗读服务鉴权失败，请检查 DeepSeek API Key。");
  }
  if (status === 400) {
    return new TtsProviderError(
      "当前文本无法朗读或未通过内容审核，请调整后重试。"
    );
  }
  if (status === 429) {
    return new TtsProviderError(
      "朗读服务请求过于频繁或达到并发上限，请稍后重试。"
    );
  }
  if (status === 503 || status === 504) {
    return new TtsProviderError(
      `朗读服务繁忙或处理超时（HTTP ${status}），请稍后重试。`
    );
  }
  return new TtsProviderError(
    `朗读服务暂时不可用（HTTP ${status}），请稍后重试。`
  );
}

async function streamBinaryPcmResponse(
  response: Response,
  signal: AbortSignal,
  onChunk: (pcm: Buffer, sampleRate: number) => void
): Promise<void> {
  const reader = response.body?.getReader();
  if (!reader) throw new TtsProviderError("朗读服务没有返回音频。");
  let pending: Buffer = Buffer.alloc(0);
  let carry: Buffer = Buffer.alloc(0);
  let headerState: "unknown" | "wav" | "raw" = "unknown";
  let sampleRate = 24_000;
  let bytesRead = 0;
  let emittedBytes = 0;
  const emit = (data: Buffer) => {
    if (data.length === 0) return;
    const combined = carry.length > 0 ? Buffer.concat([carry, data]) : data;
    const even = combined.length - (combined.length % 2);
    if (even > 0) {
      emittedBytes += even;
      onChunk(combined.subarray(0, even), sampleRate);
    }
    carry = combined.subarray(even);
  };
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    if (signal.aborted) cancel();
    while (true) {
      const { value, done } = await reader.read();
      if (signal.aborted) throw new TtsProviderError("朗读已取消。");
      if (done) break;
      const chunk = Buffer.from(value);
      bytesRead += chunk.byteLength;
      if (headerState === "raw" || headerState === "wav") {
        emit(chunk);
        continue;
      }
      pending = Buffer.concat([pending, chunk]);
      if (pending.length < 12) continue;
      if (!startsWithRiff(pending)) {
        headerState = "raw";
        const data = pending;
        pending = Buffer.alloc(0);
        emit(data);
        continue;
      }
      const header = findWavDataChunk(pending);
      if (!header) {
        if (pending.length > 1_000_000)
          throw new TtsProviderError("朗读服务返回的音频格式无效。");
        continue;
      }
      headerState = "wav";
      sampleRate = header.sampleRate;
      const payload = pending.subarray(header.offset);
      pending = Buffer.alloc(0);
      emit(payload);
    }
    if (headerState === "unknown" && pending.length > 0) {
      if (startsWithRiff(pending))
        throw new TtsProviderError("朗读服务返回的音频格式无效。");
      emit(pending);
    }
    if (bytesRead === 0 || emittedBytes === 0)
      throw new TtsProviderError("朗读服务没有返回音频。");
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

async function streamDeepSeek(
  options: StreamCloudTtsSegmentOptions
): Promise<void> {
  const { config, text, voice, signal, fetcher, onChunk } = options;
  const response = await post(
    fetcher,
    config.site ? `${config.baseUrl}/tts` : deepSeekTtsUrl(config.baseUrl),
    {
      method: "POST",
      headers: {
        ...(config.site ? siteVoiceHeaders(config.site) : {}),
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        text,
        voice_id: voice.trim() || "stella",
        format: "pcm",
        filter_markdown: true
      })
    },
    signal
  );
  if (!response.ok) {
    if (config.site) throw new TtsProviderError(await siteVoiceError(response));
    await response.body?.cancel().catch(() => undefined);
    throw deepSeekStatusError(response.status);
  }
  await streamBinaryPcmResponse(response, signal, onChunk);
}

async function streamOpenAiCompatible(
  options: StreamCloudTtsSegmentOptions
): Promise<void> {
  const { config, text, voice, speed, signal, fetcher, onChunk } = options;
  const headers: Record<string, string> = {
    "Content-Type": "application/json"
  };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  const response = await post(
    fetcher,
    `${baseUrl(config.baseUrl)}/audio/speech`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: config.model,
        input: text,
        voice: voice || "alloy",
        response_format: "pcm",
        speed
      })
    },
    signal
  );
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw statusError(response.status);
  }
  await streamBinaryPcmResponse(response, signal, onChunk);
}

export async function streamCloudTtsSegment(
  options: StreamCloudTtsSegmentOptions
): Promise<void> {
  const { config, signal } = options;
  if (config.id === "local-kokoro")
    throw new TtsProviderError("本地朗读无需云端接口。");
  try {
    if (config.id === "mimo-token-plan" || config.id === "mimo-api")
      await streamMimo(options);
    else if (config.id === "aliyun-token-plan" || config.id === "aliyun-api")
      await streamAliyun(options);
    else if (config.id === "deepseek-api" || config.id === "official-site")
      await streamDeepSeek(options);
    else await streamOpenAiCompatible(options);
  } catch (error) {
    if (signal.aborted) throw error;
    if (error instanceof TtsProviderError) throw error;
    throw new TtsProviderError(
      "无法连接朗读服务，请检查网络和接口配置后重试。"
    );
  }
}
