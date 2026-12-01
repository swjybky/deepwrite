<script setup lang="ts">
import type { DwPreset } from "@deepwrite/contracts/renderer";
import { computed } from "vue";
import { dwPresetMemberT } from "./dwPresetMemberLabels";
import PopupSelect from "./PopupSelect.vue";

const t = dwPresetMemberT;

const FOLLOW = "@follow";
const NONE = "@none";

const defaultMode = defineModel<string>("defaultMode", { required: true });
const overrides = defineModel<Record<string, string | null>>("overrides", {
  required: true
});
const props = defineProps<{
  preset: DwPreset;
  disabled: boolean;
}>();

const modeOptions = computed(() =>
  props.preset.modes.map((mode) => ({ value: mode.id, label: mode.name }))
);

function groupOptions(group: DwPreset["groups"][number]) {
  return [
    { value: FOLLOW, label: t("followMode") },
    { value: NONE, label: t("noVariant") },
    ...group.variants.map((variant) => ({
      value: variant.id,
      label: variant.name
    }))
  ];
}

function valueOf(groupId: string): string {
  const value = overrides.value[groupId];
  return value === undefined ? FOLLOW : (value ?? NONE);
}

function setOverride(groupId: string, value: string | number): void {
  const rest = Object.fromEntries(
    Object.entries(overrides.value).filter(([id]) => id !== groupId)
  );
  overrides.value =
    value === FOLLOW
      ? rest
      : { ...rest, [groupId]: value === NONE ? null : String(value) };
}
</script>

<template>
  <div class="selection-fields">
    <div class="selection-field">
      <span class="selection-label">{{ t("defaultMode") }}</span>
      <PopupSelect
        v-model="defaultMode"
        :options="modeOptions"
        :accessible-label="t('defaultMode')"
        :disabled="disabled"
        :menu-z-index="1200"
      />
    </div>
    <div v-if="preset.groups.length" class="selection-field">
      <span class="selection-label">{{ t("versionOverrides") }}</span>
      <p class="selection-hint">{{ t("versionOverridesHint") }}</p>
      <div class="override-list">
        <div
          v-for="group in preset.groups"
          :key="group.id"
          class="override-row"
        >
          <span class="override-group" :title="group.name">{{
            group.name
          }}</span>
          <PopupSelect
            :model-value="valueOf(group.id)"
            :options="groupOptions(group)"
            :accessible-label="t('groupVersion', { arg0: group.name })"
            :disabled="disabled"
            :menu-z-index="1200"
            @update:model-value="setOverride(group.id, $event)"
          />
        </div>
      </div>
    </div>
    <p v-else class="selection-hint">{{ t("noGroups") }}</p>
  </div>
</template>

<style scoped>
.selection-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}
.selection-field {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
}
.selection-label {
  color: var(--text-secondary);
  font-size: 0.821429rem;
  font-weight: 620;
}
.selection-hint {
  margin: 0;
  color: var(--text-tertiary);
  font-size: 0.785714rem;
  line-height: 1.45;
}
.override-list {
  display: grid;
  gap: 8px;
}
.override-row {
  display: grid;
  grid-template-columns: minmax(80px, 140px) minmax(0, 1fr);
  align-items: center;
  gap: 10px;
}
.override-group {
  overflow: hidden;
  color: var(--text-primary);
  font-size: 0.857143rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
