<script setup lang="ts">
import { AGENT_TEAM_USAGE_INSTRUCTIONS_MAX_LENGTH } from "@deepwrite/contracts/renderer";
import { useId } from "vue";
import { createScopedTranslator } from "../i18n";
import AgentTeamSwitch from "./AgentTeamSwitch.vue";
import AppIcon from "./AppIcon.vue";
import {
  useTeamUsageGeneration,
  type TeamUsageOptions
} from "./useTeamUsageGeneration";

const t = createScopedTranslator("components.agentTeamOptions");
const instructionsId = useId();
const parallelSubagents = defineModel<boolean>("parallelSubagents", {
  required: true
});
const usageInstructions = defineModel<string>("usageInstructions", {
  required: true
});
const props = defineProps<TeamUsageOptions>();
const { generate, cancel, preview, applyPreview } = useTeamUsageGeneration(
  props,
  usageInstructions,
  parallelSubagents
);
</script>

<template>
  <section class="team-settings" :aria-label="t('teamSettings')">
    <header>
      <div class="usage-title">
        <label :for="instructionsId">{{ t("usageInstructions") }}</label>
        <button v-if="cancel" type="button" class="generate" @click="cancel()">
          {{ t("stop") }}
        </button>
        <button
          v-else-if="!readOnly && !preview"
          type="button"
          class="generate"
          :disabled="disabled"
          @click="generate"
        >
          <AppIcon name="wand" :size="15" />
          {{ t("generate") }}
        </button>
      </div>
      <label class="parallel-toggle">
        {{ t("parallelSubagents") }}
        <AgentTeamSwitch
          v-model="parallelSubagents"
          :disabled="disabled || readOnly"
        />
      </label>
    </header>
    <textarea
      :id="instructionsId"
      v-model="usageInstructions"
      :maxlength="AGENT_TEAM_USAGE_INSTRUCTIONS_MAX_LENGTH"
      :disabled="disabled"
      :readonly="readOnly"
      :aria-busy="Boolean(cancel)"
      rows="4"
    />
    <section v-if="preview" class="preview" :aria-label="t('generated')">
      <header>
        <strong>{{ t("generated") }}</strong>
        <div class="preview-actions">
          <button type="button" class="secondary-button" @click="preview = ''">
            {{ t("keep") }}
          </button>
          <button type="button" class="primary-button" @click="applyPreview">
            {{ t("replace") }}
          </button>
        </div>
      </header>
      <p>{{ preview }}</p>
    </section>
  </section>
</template>

<style scoped>
.team-settings {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 16px;
  font-size: 1.07143rem;
  font-weight: 650;
}
.usage-title,
.preview-actions,
.generate,
.parallel-toggle {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}
.generate {
  gap: 5px;
  padding: 5px 9px;
  border: 0;
  border-radius: 8px;
  background: var(--accent-soft);
  color: var(--accent);
  font: inherit;
  font-size: 0.928571rem;
  font-weight: 560;
  cursor: pointer;
}
.generate:enabled:hover {
  box-shadow: inset 0 0 0 1px var(--accent);
}
.generate:disabled {
  opacity: 0.5;
  cursor: default;
}
.preview {
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--accent-soft);
}
.preview header {
  font-size: 1rem;
}
.preview-actions button {
  padding: 6px 12px;
  font: inherit;
  font-size: 0.928571rem;
  font-weight: 560;
  border-radius: 8px;
  border: 1px solid var(--theme-line);
  color: var(--text-primary);
  background: var(--surface-raised);
  cursor: pointer;
}
.preview-actions .primary-button {
  border-color: var(--text-primary);
  background: var(--text-primary);
  color: var(--surface-main);
}
.preview-actions button:hover {
  opacity: 0.8;
}
.preview p {
  margin: 10px 0 0;
  max-height: 16em;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.6;
}
.parallel-toggle {
  color: var(--text-secondary);
  font-size: 0.928571rem;
  font-weight: 560;
}
.parallel-toggle:has(input:enabled) {
  cursor: pointer;
}
textarea {
  box-sizing: border-box;
  width: 100%;
  field-sizing: content;
  min-height: calc(6.4em + 26px);
  max-height: calc(14.4em + 26px);
  padding: 12px 14px;
  resize: vertical;
  border: 1px solid var(--theme-line);
  border-radius: 12px;
  outline: 0;
  background: var(--surface-raised);
  color: var(--text-primary);
  font: inherit;
  line-height: 1.6;
}
textarea:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
</style>
