import { createScopedTranslator } from "../i18n";
import {
  BUILT_IN_REASONING_LEVELS,
  activeSubagentDraw,
  isJevModel,
  resolveDrawEvaluationMethod,
  resolveSubagentAntigravityModelOverride,
  resolveSubagentBaseModelOverride,
  type AntigravitySubagentModelTier,
  type BuiltInReasoningLevel,
  type ModelConfig,
  type ShortAgentSubagentDefinition,
  type SubagentModelOverrides,
  type SubagentWebSearchMode,
  type ThinkingLevel
} from "@deepwrite/contracts/renderer";
import { cloneSubagentDraw, savedSubagentDraw } from "./agentTeamDrawDraft";
import { BUILT_IN_THINKING_LABELS } from "./agentTeamSettingsMeta";

const t = createScopedTranslator("components.agentTeamSettingsEditorHelpers");

interface DraftTeamLike {
  parentAgentId: string;
  subagents: readonly ShortAgentSubagentDefinition[];
}

/**
 * The persisted form of a member's web search mode: following the main agent
 * is the default and is not stored, so choosing it again leaves no trace.
 */
export function savedWebSearchField(mode: SubagentWebSearchMode | undefined): {
  webSearchMode?: SubagentWebSearchMode;
} {
  return mode === "on" || mode === "off" ? { webSearchMode: mode } : {};
}

export function agentTeamThinkingLabel(level: ThinkingLevel): string {
  if (level === "off") return t("off");
  return BUILT_IN_REASONING_LEVELS.includes(level as BuiltInReasoningLevel)
    ? BUILT_IN_THINKING_LABELS[level as BuiltInReasoningLevel]
    : t("customValue", {
        arg0: level
      });
}

export function agentTeamModelDefaults(model: ModelConfig | undefined): {
  thinkingLevel: ThinkingLevel;
  temperature: number;
} {
  return {
    thinkingLevel: model?.defaultThinkingLevel ?? "medium",
    temperature: model?.temperatureOptions[1] ?? 0.7
  };
}

export function nextCopiedSubagentName(
  name: string,
  existingNames: readonly string[],
  maxLength: number
): string {
  const trimmed = name.trim() || t("untitledSubagent");
  const existing = new Set(
    existingNames.map((item) => item.trim().toLocaleLowerCase())
  );
  const numbered = trimmed.match(/^(.*) (\d+)$/);
  const base = numbered?.[1]?.trim() || trimmed;
  let index = numbered ? Number(numbered[2]) + 1 : 2;

  for (let attempt = 0; attempt < 10_000; attempt += 1, index += 1) {
    const suffix = ` ${index}`;
    const allowedBaseLength = Math.max(1, maxLength - suffix.length);
    const candidateBase =
      base.length <= allowedBaseLength
        ? base
        : base.slice(0, allowedBaseLength).trimEnd();
    const candidate = `${candidateBase}${suffix}`.slice(0, maxLength);
    if (!existing.has(candidate.toLocaleLowerCase())) {
      return candidate;
    }
  }

  return `${base} ${Date.now()}`.slice(0, maxLength);
}

export function antigravityTierLabel(
  tier: AntigravitySubagentModelTier
): string {
  if (tier === "flash_lite") return t("antigravityTierFlashLite");
  if (tier === "flash") return t("antigravityTierFlash");
  return t("antigravityTierPro");
}

export function clonedSubagentModelFields(
  subagent: Pick<
    ShortAgentSubagentDefinition,
    "modelMode" | "modelId" | "thinkingLevel" | "temperature" | "modelOverrides"
  >
): Pick<
  ShortAgentSubagentDefinition,
  "modelMode" | "modelId" | "thinkingLevel" | "temperature" | "modelOverrides"
> {
  const modelMode = subagent.modelMode ?? "inherit";
  if (modelMode !== "custom") {
    return { modelMode: "inherit" };
  }
  const baseOverride = resolveSubagentBaseModelOverride(subagent);
  const antigravityOverride = resolveSubagentAntigravityModelOverride(subagent);
  const modelOverrides: SubagentModelOverrides | undefined =
    baseOverride || antigravityOverride
      ? {
          ...(baseOverride ? { base: { ...baseOverride } } : {}),
          ...(antigravityOverride
            ? { antigravity: { ...antigravityOverride } }
            : {})
        }
      : undefined;
  const legacyModelId = baseOverride?.modelId ?? subagent.modelId;
  const legacyThinkingLevel =
    baseOverride?.thinkingLevel ?? subagent.thinkingLevel;
  const legacyTemperature = baseOverride?.temperature ?? subagent.temperature;
  return {
    modelMode: "custom",
    ...(legacyModelId ? { modelId: legacyModelId } : {}),
    ...(legacyThinkingLevel !== undefined
      ? { thinkingLevel: legacyThinkingLevel }
      : {}),
    ...(legacyTemperature !== undefined
      ? { temperature: legacyTemperature }
      : {}),
    ...(modelOverrides ? { modelOverrides } : {})
  };
}

export function savedSubagentModelFields(
  subagent: Pick<
    ShortAgentSubagentDefinition,
    "modelMode" | "modelId" | "thinkingLevel" | "temperature" | "modelOverrides"
  >
): Pick<
  ShortAgentSubagentDefinition,
  "modelMode" | "modelId" | "thinkingLevel" | "temperature" | "modelOverrides"
> {
  if (subagent.modelMode !== "custom") {
    return { modelMode: "inherit" };
  }
  const rawBase =
    subagent.modelOverrides?.base ??
    (subagent.modelId?.trim() && subagent.thinkingLevel !== undefined
      ? {
          channel: "base" as const,
          modelId: subagent.modelId.trim(),
          thinkingLevel: subagent.thinkingLevel,
          ...(subagent.thinkingLevel === "off" &&
          subagent.temperature !== undefined
            ? { temperature: subagent.temperature }
            : {})
        }
      : undefined);
  const baseSlot = rawBase
    ? {
        channel: "base" as const,
        modelId: rawBase.modelId.trim(),
        thinkingLevel: rawBase.thinkingLevel,
        ...(rawBase.thinkingLevel === "off" && rawBase.temperature !== undefined
          ? { temperature: rawBase.temperature }
          : {})
      }
    : undefined;
  const antigravitySlot = subagent.modelOverrides?.antigravity
    ? { ...subagent.modelOverrides.antigravity }
    : undefined;
  const modelOverrides: SubagentModelOverrides | undefined =
    baseSlot || antigravitySlot
      ? {
          ...(baseSlot ? { base: baseSlot } : {}),
          ...(antigravitySlot ? { antigravity: antigravitySlot } : {})
        }
      : undefined;
  return {
    modelMode: "custom",
    ...(baseSlot
      ? {
          modelId: baseSlot.modelId,
          thinkingLevel: baseSlot.thinkingLevel,
          ...(baseSlot.thinkingLevel === "off" &&
          baseSlot.temperature !== undefined
            ? { temperature: baseSlot.temperature }
            : {})
        }
      : subagent.modelId?.trim()
        ? {
            modelId: subagent.modelId.trim(),
            ...(subagent.thinkingLevel !== undefined
              ? { thinkingLevel: subagent.thinkingLevel }
              : {}),
            ...(subagent.thinkingLevel === "off" &&
            subagent.temperature !== undefined
              ? { temperature: subagent.temperature }
              : {})
          }
        : {}),
    ...(modelOverrides ? { modelOverrides } : {})
  };
}

export function createCopiedSubagent(
  source: ShortAgentSubagentDefinition,
  existing: readonly Pick<ShortAgentSubagentDefinition, "name">[],
  nextId: string,
  maxNameLength: number
): ShortAgentSubagentDefinition {
  const draw = cloneSubagentDraw(source.draw);
  return {
    ...source,
    ...(source.modelOverrides
      ? { modelOverrides: structuredClone(source.modelOverrides) }
      : {}),
    ...(draw ? { draw } : {}),
    ...(source.dwPreset ? { dwPreset: structuredClone(source.dwPreset) } : {}),
    id: nextId,
    name: nextCopiedSubagentName(
      source.name,
      existing.map((item) => item.name),
      maxNameLength
    )
  };
}

/** Shared by members (multi-channel) and the evaluators of their auto draws (base-only). */
function customModelProblem(
  settings: Pick<
    ShortAgentSubagentDefinition,
    "modelMode" | "modelId" | "thinkingLevel" | "temperature" | "modelOverrides"
  > & { evaluationMethod?: "llm" | "jev" | undefined },
  models: readonly ModelConfig[],
  owner: string,
  options?: { requireJev?: boolean; multiChannel?: boolean }
): string | null {
  const requireJev = options?.requireJev === true;
  if (!requireJev && settings.modelMode !== "custom") return null;

  const antigravitySlot = options?.multiChannel
    ? settings.modelOverrides?.antigravity
    : undefined;
  const baseSlot = options?.multiChannel
    ? settings.modelOverrides?.base
    : undefined;
  const baseModelId = baseSlot?.modelId ?? settings.modelId;
  const baseThinkingLevel = baseSlot?.thinkingLevel ?? settings.thinkingLevel;
  const baseTemperature = baseSlot?.temperature ?? settings.temperature;
  const hasBaseCandidate = Boolean(
    baseSlot ||
    baseModelId?.trim() ||
    baseThinkingLevel !== undefined ||
    baseTemperature !== undefined
  );

  if (options?.multiChannel && !hasBaseCandidate) {
    if (antigravitySlot) return null;
    return t("selectAtLeastOneChannelModel");
  }

  if (!baseModelId?.trim()) {
    return requireJev
      ? t("selectAJevModelForEvaluation")
      : t("selectAModelForASeparateConfiguration");
  }
  const model = models.find((candidate) => candidate.id === baseModelId);
  if (!model) {
    return t("theModelSelectedForSubagentValueNoLongerExists", {
      arg0: owner
    });
  }
  if (requireJev) {
    if (!isJevModel(model)) {
      return t("jevEvaluationRequiresAJevModel", { arg0: owner });
    }
    return null;
  }
  if (isJevModel(model)) {
    return t("textGenerationCannotUseAJevModel", { arg0: owner });
  }
  if (baseThinkingLevel === undefined) {
    return t("selectAReasoningLevelForASeparateConfiguration");
  }
  if (
    baseThinkingLevel !== "off" &&
    !model.thinkingLevelOptions.includes(baseThinkingLevel)
  ) {
    return t("theReasoningLevelForSubagentValueIsNotAvailable", {
      arg0: owner
    });
  }
  if (baseThinkingLevel !== "off") return null;
  if (baseTemperature === undefined) {
    return t("selectATemperatureWhenReasoningIsOff");
  }
  if (!model.temperatureOptions.includes(baseTemperature)) {
    return t("theTemperatureForSubagentValueIsNotAvailableIn", {
      arg0: owner
    });
  }
  return null;
}

export function validateAgentTeamDraft(
  teams: readonly Pick<DraftTeamLike, "subagents">[],
  models: readonly ModelConfig[]
): string | null {
  for (const team of teams) {
    const ids = new Set<string>();
    const names = new Set<string>();
    for (const subagent of team.subagents) {
      if (!subagent.name.trim()) return t("subagentNameIsRequired");
      if (!subagent.description.trim())
        return t("subagentCapabilitiesAreRequired");
      if (!subagent.systemPrompt.trim())
        return t("subagentSystemPromptIsRequired");
      const owner = subagent.name.trim() || t("untitled");
      const modelProblem = customModelProblem(subagent, models, owner, {
        multiChannel: true
      });
      if (modelProblem) return modelProblem;
      const draw = activeSubagentDraw(subagent);
      if (draw?.selection === "auto") {
        const evaluatorProblem = customModelProblem(
          draw.evaluator,
          models,
          t("evaluatorOfValue", { arg0: owner }),
          {
            requireJev: resolveDrawEvaluationMethod(draw.evaluator) === "jev"
          }
        );
        if (evaluatorProblem) return evaluatorProblem;
      }
      const id = subagent.id.toLocaleLowerCase();
      const name = subagent.name.trim().toLocaleLowerCase();
      if (ids.has(id)) return t("subagentIDsMustBeUniqueWithinAPrimaryAgent");
      if (names.has(name))
        return t("subagentNamesMustBeUniqueWithinAPrimaryAgent");
      ids.add(id);
      names.add(name);
    }
  }
  return null;
}

/**
 * Stable signature of the editable team draft. Only fields that are persisted
 * take part, so toggling a model mode back and forth does not mark it dirty.
 */
export function agentTeamDraftSignature(
  parallelSubagents: boolean,
  teams: readonly DraftTeamLike[]
): string {
  return JSON.stringify([
    parallelSubagents,
    teams.map((team) => [
      team.parentAgentId,
      team.subagents.map((subagent) => {
        const savedModel = savedSubagentModelFields(subagent);
        const custom = savedModel.modelMode === "custom";
        return [
          subagent.id,
          subagent.name.trim(),
          subagent.description.trim(),
          subagent.systemPrompt.trim(),
          subagent.enabled,
          subagent.agentMode ?? "standard",
          savedWebSearchField(subagent.webSearchMode).webSearchMode ?? null,
          custom ? "custom" : "inherit",
          custom ? (savedModel.modelId ?? null) : null,
          custom ? (savedModel.thinkingLevel ?? null) : null,
          custom && savedModel.thinkingLevel === "off"
            ? (savedModel.temperature ?? null)
            : null,
          custom
            ? (savedModel.modelOverrides?.antigravity?.tier ?? null)
            : null,
          savedSubagentDraw(subagent.draw) ?? null,
          subagent.dwPreset
            ? [
                subagent.dwPreset.hash,
                subagent.dwPreset.defaultMode,
                subagent.dwPreset.enabledModes ?? null,
                Object.entries(subagent.dwPreset.variantOverrides).sort(
                  ([left], [right]) => (left < right ? -1 : 1)
                )
              ]
            : null
        ];
      })
    ])
  ]);
}
