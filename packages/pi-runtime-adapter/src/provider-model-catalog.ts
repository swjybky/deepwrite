import type { AgentProviderRuntimeConfig } from "@deepwrite/contracts";
import type { Api, Model } from "@earendil-works/pi-ai";
import {
  getBuiltinModel,
  getBuiltinModels,
  getBuiltinProviders
} from "@earendil-works/pi-ai/providers/all";
import { findLongestModelIdBoundaryMatch } from "./model-id-matching";
import {
  findDeepWriteRuntimeModel,
  findLegacyCompletionsModel
} from "./runtime-model-catalog";
import { findVolcengineRuntimeModel } from "./volcengine-runtime";
import { isGeminiOpenAIConfig } from "./gemini-openai";
import { findSiteOfficialRuntimeModel } from "./site-official-model-catalog";

export function findProviderModel(
  config: AgentProviderRuntimeConfig
): Model<Api> | undefined {
  const official = findSiteOfficialRuntimeModel(config);
  if (official) return official;
  // Pi 1.7 does not yet ship M4. Apply MiniMax's chat contract only
  // to the direct API; independent gateways own their protocol and limits.
  if (
    config.api === "openai-completions" &&
    (config.requestModelId ?? config.modelId) === "MiniMax-M4" &&
    /^https:\/\/api\.(?:minimax\.io|minimaxi\.com)\/v1\/?$/iu.test(
      config.baseUrl
    )
  ) {
    return {
      id: "MiniMax-M4",
      name: "MiniMax M4",
      api: config.api,
      provider: "minimax",
      baseUrl: config.baseUrl,
      reasoning: true,
      thinkingLevelMap: {
        off: null,
        minimal: "low",
        low: "low",
        medium: "medium",
        high: "high",
        xhigh: "xhigh",
        max: "max"
      },
      input: ["text", "image"],
      cost: { input: 0.8, output: 3.1, cacheRead: 0.05, cacheWrite: 0 },
      contextWindow: 1_000_000,
      maxTokens: 262_144,
      compat: {
        supportsDeveloperRole: false,
        supportsStore: false,
        supportsReasoningEffort: true
      }
    } satisfies Model<"openai-completions">;
  }
  const local = findDeepWriteRuntimeModel(config.modelId);
  // Argon keeps DeepWrite's streaming cap; GPT-5 Chat must not match the reasoning chat-latest suffix.
  if (local?.id === "gemini-4-argon" || local?.id === "gpt-5-chat-latest") {
    return local;
  }
  const provider = getBuiltinProviders().find(
    (candidate) => candidate.toLowerCase() === config.provider.toLowerCase()
  );
  if (provider) {
    const model = findLongestModelIdBoundaryMatch(
      getBuiltinModels(provider),
      config.modelId
    ) as Model<Api> | undefined;
    // A K3 prefix match can supply Moonshot's regional URL, but not another protocol's endpoint.
    if (model?.id === "kimi-k3" && local?.id === "kimi-k3.2-flash") {
      return model.api === local.api
        ? { ...local, baseUrl: model.baseUrl }
        : local;
    }
    if (model) return model;
    // Pi 1.12 dropped GPT-5. Its limits match GPT-5.1, but thinking cannot be disabled.
    if (provider === "openai" && config.modelId.toLowerCase() === "gpt-5") {
      const source = getBuiltinModel("openai", "gpt-5.1");
      return {
        ...source,
        id: "gpt-5",
        name: "GPT-5",
        thinkingLevelMap: {
          ...source.thinkingLevelMap,
          off: null,
          minimal: "minimal"
        }
      };
    }
  }
  const fallback =
    findVolcengineRuntimeModel(config) ??
    (config.api === "openai-completions"
      ? findLegacyCompletionsModel(
          config.provider.toLowerCase(),
          config.modelId
        )
      : undefined) ??
    local;
  if (fallback) return fallback;

  if (config.api === "google-generative-ai" || isGeminiOpenAIConfig(config)) {
    return findLongestModelIdBoundaryMatch(
      getBuiltinModels("google"),
      config.modelId.replace(/^(?:google|models)\//iu, "")
    ) as Model<Api> | undefined;
  }

  // Gateway provider names identify routes rather than model families. Claude's
  // native API still needs its catalog's thinking and sampling compatibility.
  return config.api === "anthropic-messages"
    ? (findLongestModelIdBoundaryMatch(
        getBuiltinModels("anthropic"),
        config.modelId
      ) as Model<Api> | undefined)
    : undefined;
}
