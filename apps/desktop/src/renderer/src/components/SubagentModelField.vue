<script setup lang="ts">
import type {
  AntigravitySubagentModelTier,
  ShortAgentSubagentModelMode,
  SubagentModelOverrides,
  ThinkingLevel
} from "@deepwrite/contracts/renderer";
import { computed } from "vue";
import { createScopedTranslator } from "../i18n";
import type { ModelSelectOption } from "../utils/modelSelectOptions";
import AgentTeamSegmented from "./AgentTeamSegmented.vue";
import ConversationModelConfigSelect from "./ConversationModelConfigSelect.vue";
import type { PopupSelectOption } from "./PopupSelect.vue";

const t = createScopedTranslator("components.subagentModelField");

const props = defineProps<{
  name: string;
  modelMode?: ShortAgentSubagentModelMode | undefined;
  modelId?: string | undefined;
  thinkingLevel?: ThinkingLevel | undefined;
  temperature?: number | undefined;
  modelOverrides?: SubagentModelOverrides | undefined;
  antigravityEnabled?: boolean | undefined;
  modelOptions: readonly (ModelSelectOption | PopupSelectOption)[];
  thinkingOptions: readonly PopupSelectOption[];
  temperatureOptions: readonly PopupSelectOption[];
  disabled: boolean;
}>();

const emit = defineEmits<{
  setMode: [mode: ShortAgentSubagentModelMode];
  setBaseMode: [mode: ShortAgentSubagentModelMode];
  setModelId: [modelId: string];
  setThinkingLevel: [level: string];
  setTemperature: [temperature: number];
  setAntigravityTier: [tier: AntigravitySubagentModelTier | "inherit"];
}>();

const custom = computed(() => props.modelMode === "custom");
const dualSlot = computed(() => Boolean(props.antigravityEnabled));
const effectiveBaseModelId = computed(
  () => props.modelOverrides?.base?.modelId ?? props.modelId ?? ""
);
const effectiveBaseThinkingLevel = computed(
  () => props.modelOverrides?.base?.thinkingLevel ?? props.thinkingLevel
);
const effectiveBaseTemperature = computed(
  () => props.modelOverrides?.base?.temperature ?? props.temperature
);
const baseSlotCustom = computed(() =>
  Boolean(props.modelOverrides?.base || props.modelId?.trim())
);
const antigravityTier = computed<AntigravitySubagentModelTier | "inherit">(
  () => props.modelOverrides?.antigravity?.tier ?? "inherit"
);

const modeOptions = computed(() => [
  { value: "inherit" as const, label: t("usePrimaryAgentModel") },
  { value: "custom" as const, label: t("configureModelSeparately") }
]);
const baseSlotModeOptions = computed(() => [
  { value: "inherit" as const, label: t("followChannelPrimary") },
  { value: "custom" as const, label: t("specifyModel") }
]);
const antigravityTierOptions = computed(() => [
  { value: "inherit" as const, label: t("antigravityTierInherit") },
  { value: "flash_lite" as const, label: t("antigravityTierFlashLite") },
  { value: "flash" as const, label: t("antigravityTierFlash") },
  { value: "pro" as const, label: t("antigravityTierPro") }
]);
const antigravityTierHint = computed(() => {
  switch (antigravityTier.value) {
    case "flash_lite":
      return t("antigravityTierHintFlashLite");
    case "flash":
      return t("antigravityTierHintFlash");
    case "pro":
      return t("antigravityTierHintPro");
    default:
      return t("antigravityTierHintInherit");
  }
});
const normalizedThinkingOptions = computed(() =>
  props.thinkingOptions.map((option) => ({
    value: String(option.value) as ThinkingLevel,
    label: option.label
  }))
);
const normalizedTemperatureOptions = computed(() =>
  props.temperatureOptions.map((option) => ({
    value: Number(option.value),
    label: option.label
  }))
);
</script>

<template>
  <div class="model-field">
    <span class="model-field-label">{{ t("modelSettings") }}</span>
    <AgentTeamSegmented
      :model-value="custom ? 'custom' : 'inherit'"
      :options="modeOptions"
      :name="name"
      :label="t('subagentModelSettings')"
      :disabled="disabled"
      @update:model-value="emit('setMode', $event)"
    />

    <template v-if="custom && !dualSlot">
      <div class="model-run-settings">
        <ConversationModelConfigSelect
          class="model-select"
          variant="field"
          hides-web-search
          :menu-z-index="1200"
          :selected-model-id="effectiveBaseModelId"
          :model-options="modelOptions"
          :thinking-level="effectiveBaseThinkingLevel ?? 'medium'"
          :thinking-options="normalizedThinkingOptions"
          :shows-temperature="effectiveBaseThinkingLevel === 'off'"
          :temperature="effectiveBaseTemperature ?? 0.7"
          :temperature-options="normalizedTemperatureOptions"
          :accessible-label="t('selectSubagentModel')"
          :placeholder="t('selectAModel')"
          :disabled="disabled || modelOptions.length === 0"
          @select-model="emit('setModelId', $event)"
          @select-thinking="emit('setThinkingLevel', $event)"
          @select-temperature="emit('setTemperature', $event)"
        />
      </div>
      <p v-if="modelOptions.length === 0" class="model-empty-hint">
        {{ t("noModelsAvailableAddOneInModelSettingsFirst") }}
      </p>
    </template>

    <div v-else-if="custom && dualSlot" class="model-channel-slots">
      <section class="channel-slot" :aria-label="t('baseChannelSlotLabel')">
        <div class="channel-slot-header">
          <span class="channel-slot-title">{{ t("baseChannelSlot") }}</span>
          <AgentTeamSegmented
            :model-value="baseSlotCustom ? 'custom' : 'inherit'"
            :options="baseSlotModeOptions"
            :name="`${name}-base-slot`"
            :label="t('baseChannelSlotLabel')"
            :disabled="disabled"
            @update:model-value="emit('setBaseMode', $event)"
          />
        </div>
        <div v-if="baseSlotCustom" class="model-run-settings">
          <ConversationModelConfigSelect
            class="model-select"
            variant="field"
            hides-web-search
            :menu-z-index="1200"
            :selected-model-id="effectiveBaseModelId"
            :model-options="modelOptions"
            :thinking-level="effectiveBaseThinkingLevel ?? 'medium'"
            :thinking-options="normalizedThinkingOptions"
            :shows-temperature="effectiveBaseThinkingLevel === 'off'"
            :temperature="effectiveBaseTemperature ?? 0.7"
            :temperature-options="normalizedTemperatureOptions"
            :accessible-label="t('selectSubagentModel')"
            :placeholder="t('selectAModel')"
            :disabled="disabled || modelOptions.length === 0"
            @select-model="emit('setModelId', $event)"
            @select-thinking="emit('setThinkingLevel', $event)"
            @select-temperature="emit('setTemperature', $event)"
          />
          <p v-if="modelOptions.length === 0" class="model-empty-hint">
            {{ t("noModelsAvailableAddOneInModelSettingsFirst") }}
          </p>
        </div>
      </section>

      <section
        class="channel-slot"
        :aria-label="t('antigravityChannelSlotLabel')"
      >
        <div class="channel-slot-header">
          <span class="channel-slot-title">{{
            t("antigravityChannelSlot")
          }}</span>
        </div>
        <AgentTeamSegmented
          :model-value="antigravityTier"
          :options="antigravityTierOptions"
          :name="`${name}-antigravity-tier`"
          :label="t('antigravityChannelSlotLabel')"
          :disabled="disabled"
          @update:model-value="emit('setAntigravityTier', $event)"
        />
        <p class="model-empty-hint">{{ antigravityTierHint }}</p>
      </section>

      <p class="model-empty-hint">{{ t("channelScopeHint") }}</p>
    </div>
  </div>
</template>

<style scoped>
.model-field {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  justify-items: start;
  min-width: 0;
  gap: 6px;
}
.model-field :deep(.segmented) {
  flex-wrap: wrap;
}
.model-field-label {
  color: var(--text-secondary);
  font-size: 0.821429rem;
  font-weight: 620;
}
.model-run-settings {
  display: grid;
  gap: 6px;
  width: 100%;
  margin-top: 2px;
}
.model-select {
  min-width: 0;
  width: 100%;
}
.model-channel-slots {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  width: 100%;
  margin-top: 4px;
}
.channel-slot {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  justify-items: start;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 10px;
  background: var(--surface-main);
}
.channel-slot-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
}
.channel-slot-title {
  color: var(--text-primary);
  font-size: 0.821429rem;
  font-weight: 640;
}
.model-empty-hint {
  margin: 0;
  color: var(--text-tertiary);
  font-size: 0.785714rem;
  line-height: 1.45;
}
</style>
