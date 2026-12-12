<script setup lang="ts">
import { AGENT_TEAM_USAGE_INSTRUCTIONS_MAX_LENGTH } from "@deepwrite/contracts/renderer";
import { useId } from "vue";
import { createScopedTranslator } from "../i18n";
import AgentTeamSwitch from "./AgentTeamSwitch.vue";

const t = createScopedTranslator("components.agentTeamOptions");
const instructionsId = useId();
const parallelSubagents = defineModel<boolean>("parallelSubagents", {
  required: true
});
const usageInstructions = defineModel<string>("usageInstructions", {
  required: true
});
defineProps<{ disabled: boolean; readOnly: boolean }>();
</script>

<template>
  <section class="team-settings" :aria-label="t('teamSettings')">
    <header>
      <label :for="instructionsId">{{ t("usageInstructions") }}</label>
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
      rows="4"
    />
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
.parallel-toggle {
  display: inline-flex;
  align-items: center;
  gap: 10px;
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
  min-height: 76px;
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
