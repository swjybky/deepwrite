import {
  BUILT_IN_REASONING_LEVELS,
  isJevModel,
  isTextGenerationModel,
  resolveSubagentAntigravityModelOverride,
  resolveSubagentBaseModelOverride,
  type AntigravitySubagentModelTier,
  type ModelConfig,
  type ShortAgentSubagentDefinition,
  type ShortAgentSubagentModelMode,
  type SubagentModelOverrides,
  type ThinkingLevel
} from "@deepwrite/contracts/renderer";
import { computed } from "vue";
import { createScopedTranslator } from "../i18n";
import type { PopupSelectOption } from "./PopupSelect.vue";
import { buildModelSelectOptions } from "../utils/modelSelectOptions";
import {
  agentTeamModelDefaults,
  agentTeamThinkingLabel,
  antigravityTierLabel
} from "./agentTeamSettingsEditorHelpers";

const t = createScopedTranslator("components.agentTeamSettingsEditorHelpers");

/** A member's own model choice, or the evaluator model of its draws. */
export type SubagentModelTarget = Pick<
  ShortAgentSubagentDefinition,
  "modelMode" | "modelId" | "thinkingLevel" | "temperature"
> & {
  modelOverrides?: SubagentModelOverrides | undefined;
};

/**
 * Model, reasoning, temperature and multi-channel slot rules shared by the
 * short, script, novel, academic and mystery team editors.
 */
export function useSubagentModelConfig(source: {
  models: () => readonly ModelConfig[];
  disabled: () => boolean;
}) {
  const modelById = computed(
    () => new Map(source.models().map((model) => [model.id, model]))
  );
  const textModels = computed(() =>
    source.models().filter(isTextGenerationModel)
  );
  const modelOptions = computed(() =>
    buildModelSelectOptions(textModels.value)
  );
  const jevModelOptions = computed(() =>
    buildModelSelectOptions(source.models().filter(isJevModel))
  );

  function modelOf(subagent: SubagentModelTarget) {
    const modelId = subagent.modelOverrides?.base?.modelId ?? subagent.modelId;
    return modelId ? modelById.value.get(modelId) : undefined;
  }

  function syncBaseOverride(subagent: SubagentModelTarget): void {
    const existingAntigravity = subagent.modelOverrides?.antigravity;
    const modelId = subagent.modelId?.trim();
    if (
      subagent.modelMode === "custom" &&
      modelId &&
      subagent.thinkingLevel !== undefined
    ) {
      subagent.modelOverrides = {
        ...(existingAntigravity ? { antigravity: existingAntigravity } : {}),
        base: {
          channel: "base",
          modelId,
          thinkingLevel: subagent.thinkingLevel,
          ...(subagent.thinkingLevel === "off" &&
          subagent.temperature !== undefined
            ? { temperature: subagent.temperature }
            : {})
        }
      };
      return;
    }
    if (existingAntigravity) {
      subagent.modelOverrides = { antigravity: existingAntigravity };
    } else if ("modelOverrides" in subagent) {
      delete subagent.modelOverrides;
    }
  }

  function thinkingOptionsFor(
    subagent: SubagentModelTarget
  ): PopupSelectOption[] {
    const levels =
      modelOf(subagent)?.thinkingLevelOptions ?? BUILT_IN_REASONING_LEVELS;
    return [
      { value: "off", label: agentTeamThinkingLabel("off") },
      ...levels.map((value) => ({
        value,
        label: agentTeamThinkingLabel(value)
      }))
    ];
  }

  function temperatureOptionsFor(
    subagent: SubagentModelTarget
  ): PopupSelectOption[] {
    return (modelOf(subagent)?.temperatureOptions ?? [0.1, 0.7, 1]).map(
      (value) => ({ value, label: t("temperatureValue", { arg0: value }) })
    );
  }

  function applyModelRunDefaults(
    subagent: SubagentModelTarget,
    modelId: string | undefined
  ): void {
    const defaults = agentTeamModelDefaults(
      modelId ? modelById.value.get(modelId) : undefined
    );
    subagent.thinkingLevel = defaults.thinkingLevel;
    subagent.temperature = defaults.temperature;
    syncBaseOverride(subagent);
  }

  function setModelMode(
    subagent: SubagentModelTarget,
    mode: ShortAgentSubagentModelMode
  ): void {
    if (source.disabled()) return;
    subagent.modelMode = mode;
    if (mode !== "custom") {
      delete subagent.modelId;
      delete subagent.thinkingLevel;
      delete subagent.temperature;
      if ("modelOverrides" in subagent) delete subagent.modelOverrides;
      return;
    }
    const firstModel = textModels.value[0] ?? source.models()[0];
    if (
      !subagent.modelId &&
      !subagent.modelOverrides?.base &&
      !subagent.modelOverrides?.antigravity &&
      firstModel
    ) {
      subagent.modelId = firstModel.id;
    }
    if (subagent.modelId && subagent.thinkingLevel === undefined) {
      applyModelRunDefaults(subagent, subagent.modelId);
      return;
    }
    syncBaseOverride(subagent);
  }

  function setBaseSlotMode(
    subagent: SubagentModelTarget,
    mode: ShortAgentSubagentModelMode
  ): void {
    if (source.disabled()) return;
    if (mode !== "custom") {
      delete subagent.modelId;
      delete subagent.thinkingLevel;
      delete subagent.temperature;
      syncBaseOverride(subagent);
      return;
    }
    subagent.modelMode = "custom";
    const firstModel = textModels.value[0] ?? source.models()[0];
    if (!subagent.modelId && firstModel) subagent.modelId = firstModel.id;
    if (subagent.modelId && subagent.thinkingLevel === undefined) {
      applyModelRunDefaults(subagent, subagent.modelId);
      return;
    }
    syncBaseOverride(subagent);
  }

  function setModelId(subagent: SubagentModelTarget, modelId: string): void {
    if (source.disabled()) return;
    subagent.modelId = modelId;
    applyModelRunDefaults(subagent, modelId);
  }

  function setThinkingLevel(
    subagent: SubagentModelTarget,
    rawLevel: string
  ): void {
    if (source.disabled()) return;
    const level = rawLevel as ThinkingLevel;
    subagent.thinkingLevel = level;
    if (level === "off") {
      const options = temperatureOptionsFor(subagent);
      const current = subagent.temperature;
      if (
        current === undefined ||
        !options.some((option) => Object.is(option.value, current))
      ) {
        subagent.temperature = Number(
          options[1]?.value ?? options[0]?.value ?? 0.7
        );
      }
    }
    syncBaseOverride(subagent);
  }

  function setTemperature(
    subagent: SubagentModelTarget,
    temperature: number
  ): void {
    if (source.disabled()) return;
    subagent.temperature = temperature;
    syncBaseOverride(subagent);
  }

  function setAntigravityTier(
    subagent: SubagentModelTarget,
    tier: AntigravitySubagentModelTier | "inherit"
  ): void {
    if (source.disabled()) return;
    if (tier === "inherit") {
      if (subagent.modelOverrides?.base) {
        subagent.modelOverrides = { base: { ...subagent.modelOverrides.base } };
      } else if ("modelOverrides" in subagent) {
        delete subagent.modelOverrides;
      }
      return;
    }
    subagent.modelMode = "custom";
    subagent.modelOverrides = {
      ...(subagent.modelOverrides?.base
        ? { base: { ...subagent.modelOverrides.base } }
        : {}),
      antigravity: {
        channel: "antigravity",
        tier
      }
    };
  }

  function baseModelSummary(subagent: SubagentModelTarget): string | undefined {
    const baseOverride = resolveSubagentBaseModelOverride(subagent);
    const modelId = baseOverride?.modelId ?? subagent.modelId;
    if (!modelId) return undefined;
    const modelLabel = modelById.value.get(modelId)?.label ?? modelId;
    const thinkingLevel = baseOverride?.thinkingLevel ?? subagent.thinkingLevel;
    const temperature = baseOverride?.temperature ?? subagent.temperature;
    if (thinkingLevel === undefined) return modelLabel;
    if (thinkingLevel === "off" && temperature !== undefined) {
      return t("valueOffTemperatureValue", {
        arg0: modelLabel,
        arg1: temperature
      });
    }
    return `${modelLabel} · ${agentTeamThinkingLabel(thinkingLevel)}`;
  }

  function subagentModelSummary(subagent: SubagentModelTarget): string {
    if (subagent.modelMode !== "custom") return t("usePrimaryAgentModel");
    const parts: string[] = [];
    const baseSummary = baseModelSummary(subagent);
    if (baseSummary) parts.push(baseSummary);
    const antigravity = resolveSubagentAntigravityModelOverride(subagent);
    if (antigravity) {
      parts.push(
        t("antigravitySummaryValue", {
          arg0: antigravityTierLabel(antigravity.tier)
        })
      );
    }
    return parts.length > 0
      ? parts.join(" / ")
      : t("separateConfigurationNoModelSelected");
  }

  return {
    modelOptions,
    jevModelOptions,
    thinkingOptionsFor,
    temperatureOptionsFor,
    setModelMode,
    setBaseSlotMode,
    setModelId,
    setThinkingLevel,
    setTemperature,
    setAntigravityTier,
    subagentModelSummary
  };
}

export type SubagentModelConfig = ReturnType<typeof useSubagentModelConfig>;
