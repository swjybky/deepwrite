<script setup lang="ts">
import { useId } from "vue";
import { createScopedTranslator } from "../i18n";
import { dwPresetMemberT } from "./dwPresetMemberLabels";
import AppIcon from "./AppIcon.vue";

const t = createScopedTranslator("components.agentTeamSubagentSection");

defineProps<{
  count: number;
  limit: number;
  disabled: boolean;
  limitReached: boolean;
  readOnly?: boolean;
  hideLoadFromSkill?: boolean;
  showAddFromPreset?: boolean;
}>();

const emit = defineEmits<{ loadFromSkill: []; addFromPreset: []; add: [] }>();
const titleId = useId();
</script>

<template>
  <section class="subagent-section" :aria-labelledby="titleId">
    <header class="section-header">
      <div class="section-heading">
        <h3 :id="titleId">
          {{ t("subagents") }}
          <span class="section-count">{{ count }} / {{ limit }}</span>
        </h3>
      </div>
      <div v-if="!readOnly" class="section-actions">
        <button
          v-if="!hideLoadFromSkill"
          type="button"
          class="secondary-button"
          :disabled="disabled || limitReached"
          @click="emit('loadFromSkill')"
        >
          <AppIcon name="wand" :size="15" />
          {{ t("loadFromSkillLibrary") }}
        </button>
        <button
          v-if="showAddFromPreset"
          type="button"
          class="secondary-button"
          :disabled="disabled || limitReached"
          @click="emit('addFromPreset')"
        >
          <AppIcon name="plus" :size="15" />
          {{ dwPresetMemberT("addFromPreset") }}
        </button>
        <button
          type="button"
          class="secondary-button"
          :disabled="disabled || limitReached"
          @click="emit('add')"
        >
          <AppIcon name="plus" :size="15" />
          {{ t("addSubagent") }}
        </button>
      </div>
    </header>

    <div v-if="!count" class="empty-team">
      <strong>{{ t("noSubagentsYet") }}</strong>
    </div>
    <div v-else class="subagent-list">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.subagent-section {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
.section-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
}
.section-heading {
  flex: 1 1 260px;
  min-width: 0;
}
.section-heading h3 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 1.07143rem;
  font-weight: 650;
}
.section-count {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--surface-selected);
  color: var(--text-tertiary);
  font-size: 0.75rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.section-actions {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
.secondary-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 8px 12px;
  border: 1px solid var(--theme-line);
  border-radius: 9px;
  background: var(--surface-raised);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.892857rem;
  font-weight: 600;
  cursor: pointer;
}
.secondary-button:hover:not(:disabled) {
  background: var(--surface-hover);
}
.secondary-button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
.empty-team {
  padding: 28px 20px;
  border: 1px dashed var(--theme-line);
  border-radius: 12px;
  color: var(--text-secondary);
  text-align: center;
}
.subagent-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
</style>
