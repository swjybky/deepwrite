import type { AgentProviderRuntimeConfig } from "@deepwrite/contracts";
import type { Api, Model } from "@earendil-works/pi-ai";
import {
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
  const local = findDeepWriteRuntimeModel(config.modelId);
  // Argon keeps DeepWrite's streaming cap; GPT-5 Chat must not match the reasoning GPT-5 prefix.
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
    if (model) return model;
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
