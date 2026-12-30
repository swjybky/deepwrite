import { createScopedTranslator } from "../i18n";
import { builtInThinkingLabels, externalThoughtOption } from "./thinkingLabels";
import { computed } from "vue";
import {
  BUILT_IN_REASONING_LEVELS,
  type BuiltInReasoningLevel,
  type ModelConfig,
  type ThinkingLevel
} from "@deepwrite/contracts/renderer";
import {
  buildModelSelectOptions,
  modelThinkingLevels
} from "../utils/modelSelectOptions";
import type { AgentApprovalMode } from "../types/conversation";
import type { IconName } from "../types/workspace";

const t = createScopedTranslator("workspace.conversationModelOptions");

export function useConversationModelOptions(options: {
  models: ModelConfig[];
  agentBookId?: string | undefined;
  agentWorkspaceType?: string | undefined;
  selectedModelId: string;
  thinkingLevel: ThinkingLevel;
  approvalMode: AgentApprovalMode;
}) {
  const selectedModel = computed(() =>
    options.models.find((model) => model.id === options.selectedModelId)
  );
  const fallbackThinkingOptions: Array<{
    value: ThinkingLevel;
    label: string;
  }> = [
    {
      value: "off",
      get label() {
        return t("off");
      }
    },
    ...BUILT_IN_REASONING_LEVELS.map((value) => ({
      value,
      get label() {
        return builtInThinkingLabels[value];
      }
    }))
  ];

  function thinkingLabel(level: ThinkingLevel): string {
    const model = selectedModel.value;
    if (model?.executionMode === "official_agent") {
      const id = level === "off" ? model.defaultThinkingLevel : level;
      if (id === "off" || !model.thinkingLevelOptions.includes(id))
        return t("defaultLevel");
      const { label } = externalThoughtOption({ id, name: id });
      return level === "off" ? t("defaultWithLevel", { level: label }) : label;
    }
    if (level === "off") {
      return t("off");
    }
    return BUILT_IN_REASONING_LEVELS.includes(level as BuiltInReasoningLevel)
      ? builtInThinkingLabels[level as BuiltInReasoningLevel]
      : t("custom", { level: level });
  }

  const availableThinkingOptions = computed(() =>
    selectedModel.value
      ? modelThinkingLevels(selectedModel.value).map((value) => ({
          value,
          label: thinkingLabel(value)
        }))
      : fallbackThinkingOptions
  );
  const modelOptions = computed(() =>
    buildModelSelectOptions(
      options.models,
      Boolean(
        options.agentBookId &&
        ["short", "script", "wemedia", "academic", "mystery", "long"].includes(
          options.agentWorkspaceType ?? ""
        )
      )
    )
  );
  const showsTemperature = computed(
    () =>
      Boolean(selectedModel.value) &&
      selectedModel.value?.executionMode !== "official_agent" &&
      options.thinkingLevel === "off"
  );
  const temperatureOptions = computed(
    () => selectedModel.value?.temperatureOptions ?? []
  );
  const temperatureSelectOptions = computed(() =>
    temperatureOptions.value.map((value) => ({ value, label: String(value) }))
  );
  const approvalOptions = [
    {
      value: "request-approval" as const,
      get label() {
        return t("requestApproval");
      },
      get description() {
        return t("askForYourApprovalBeforeEditingOrWritingThe");
      }
    },
    {
      value: "auto-approve" as const,
      get label() {
        return t("approveAutomatically");
      },
      get description() {
        return t("automaticallyApproveEditsAndSaveThemToTheManuscript");
      }
    }
  ];
  const approvalModeIcon = computed<IconName>(() =>
    options.approvalMode === "request-approval" ? "user" : "check"
  );
  return {
    selectedModel,
    availableThinkingOptions,
    modelOptions,
    showsTemperature,
    temperatureSelectOptions,
    approvalOptions,
    approvalModeIcon
  };
}
