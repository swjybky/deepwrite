import type { Model } from "@earendil-works/pi-ai";

/** OpenAI metadata missing from the pinned Pi model catalog. */
export const OPENAI_RUNTIME_MODELS = [
  {
    id: "gpt-5-chat-latest",
    name: "GPT-5 Chat Latest",
    api: "openai-responses",
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    reasoning: false,
    input: ["text", "image"],
    cost: { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 16_384,
    thinkingLevelMap: { off: null },
    compat: { supportsStrictMode: true, supportsOpenAIGrammarTools: true },
    inputLimits: {
      maxRequestBytes: 536_870_912,
      images: {
        maxPerRequest: 1_500,
        resize: {
          maxWidth: 2_000,
          maxHeight: 2_000,
          maxBytes: 4_718_592,
          jpegQuality: 80
        }
      }
    },
    type: "chat"
  } satisfies Model<"openai-responses">,
  {
    // Core capabilities from PI's unreleased GPT-6 Astra catalog entry:
    // https://github.com/earendil-works/pi/commit/17de82d7bea18a6589677a9761baabc2060c9efb
    id: "gpt-6-astra",
    name: "GPT-6 Astra",
    api: "openai-responses",
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    compat: {
      // This marks support for the flag, not a request to enable strict mode.
      // PI then emits strict:false for ordinary tools, keeping fields optional.
      supportsStrictMode: true
    },
    reasoning: true,
    thinkingLevelMap: {
      off: null,
      minimal: null,
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
      max: "max"
    },
    input: ["text", "image"],
    // Managed-model billing comes from DeepWrite's remote catalog.
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 272_000,
    maxTokens: 128_000
  } satisfies Model<"openai-responses">,
  {
    // https://developers.openai.com/api/docs/models/gpt-6.1-sol
    id: "gpt-6.1-sol",
    name: "GPT-6.1 Sol",
    api: "openai-responses",
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    compat: {
      supportsStrictMode: true
    },
    reasoning: true,
    thinkingLevelMap: {
      off: null,
      minimal: null,
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
      max: "max"
    },
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 1_050_000,
    maxTokens: 128_000
  } satisfies Model<"openai-responses">,
  {
    // Temporarily mirror GPT-6.1 Sol until the pinned Pi catalog is updated.
    id: "gpt-6.1-terra",
    name: "GPT-6.1 Terra",
    api: "openai-responses",
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    compat: {
      supportsStrictMode: true
    },
    reasoning: true,
    thinkingLevelMap: {
      off: null,
      minimal: null,
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
      max: "max"
    },
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 1_050_000,
    maxTokens: 128_000
  } satisfies Model<"openai-responses">,
  {
    id: "gpt-6-sol",
    name: "GPT-6 Sol",
    api: "openai-responses",
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    compat: {
      supportsStrictMode: true
    },
    reasoning: true,
    thinkingLevelMap: {
      off: null,
      minimal: null,
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
      max: "max"
    },
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 272_000,
    maxTokens: 128_000
  } satisfies Model<"openai-responses">,
  {
    id: "gpt-6-luna",
    name: "GPT-6 Luna",
    api: "openai-responses",
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    compat: {
      supportsStrictMode: true
    },
    reasoning: true,
    thinkingLevelMap: {
      off: null,
      minimal: null,
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
      max: "max"
    },
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 272_000,
    maxTokens: 128_000
  } satisfies Model<"openai-responses">,
  {
    id: "gpt-5.6-sol",
    name: "GPT-5.6 Sol",
    api: "openai-responses",
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    reasoning: true,
    // The Codex model catalog exposes low through ultra for Sol. Pi carries
    // custom max/ultra values through xhigh at request time.
    thinkingLevelMap: {
      off: null,
      minimal: null,
      xhigh: "xhigh"
    },
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 272_000,
    maxTokens: 128_000
  } satisfies Model<"openai-responses">,
  {
    id: "gpt-5.6-terra",
    name: "GPT-5.6 Terra",
    api: "openai-responses",
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    reasoning: true,
    // Terra supports the same low-through-ultra reasoning range as Sol.
    thinkingLevelMap: {
      off: null,
      minimal: null,
      xhigh: "xhigh"
    },
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 272_000,
    maxTokens: 128_000
  } satisfies Model<"openai-responses">,
  {
    id: "gpt-5.6-luna",
    name: "GPT-5.6 Luna",
    api: "openai-responses",
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    reasoning: true,
    // Luna tops out at max; max is carried through Pi's xhigh slot.
    thinkingLevelMap: {
      off: null,
      minimal: null,
      xhigh: "max"
    },
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 272_000,
    maxTokens: 128_000
  } satisfies Model<"openai-responses">
] as const;
