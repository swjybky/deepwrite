<script setup lang="ts">
import type { DwPreset } from "@deepwrite/contracts/renderer";
import { computed } from "vue";
import { toggleDwPresetModes } from "./dwPresetMember";
import { dwPresetMemberT } from "./dwPresetMemberLabels";
import PopupSelect from "./PopupSelect.vue";

const t = dwPresetMemberT;

const defaultMode = defineModel<string>("defaultMode", { required: true });
/** Modes the main agent may route to; undefined means every mode. */
const enabledModes = defineModel<string[] | undefined>("enabledModes", {
  required: true
});
const props = defineProps<{
  preset: DwPreset;
  disabled: boolean;
}>();

const isMultiMode = computed(() => props.preset.modes.length > 1);

const enabledSet = computed(
  () => new Set(enabledModes.value ?? props.preset.modes.map(({ id }) => id))
);
const enabledCount = computed(
  () => props.preset.modes.filter(({ id }) => enabledSet.value.has(id)).length
);

function isEnabled(modeId: string): boolean {
  return enabledSet.value.has(modeId);
}

function isLastEnabled(modeId: string): boolean {
  return enabledCount.value === 1 && isEnabled(modeId);
}

function setModes(modeIds: readonly string[], enabled: boolean): void {
  const next = toggleDwPresetModes(
    props.preset,
    { enabledModes: enabledModes.value, defaultMode: defaultMode.value },
    modeIds,
    enabled
  );
  enabledModes.value = next.enabledModes;
  defaultMode.value = next.defaultMode;
}

const modeOptions = computed(() =>
  props.preset.modes
    .filter(({ id }) => enabledSet.value.has(id))
    .map((mode) => ({ value: mode.id, label: mode.name }))
);
</script>

<template>
  <div class="selection-fields">
    <div class="modes-overview">
      <div class="modes-overview-head">
        <span class="selection-label">{{ t("includedModes") }}</span>
        <span class="modes-overview-count">{{
          isMultiMode
            ? t("includedModesCountMulti", {
                arg0: enabledCount,
                arg1: preset.modes.length
              })
            : t("includedModesCountSingle")
        }}</span>
      </div>
      <div class="mode-chips">
        <button
          v-for="mode in preset.modes"
          :key="mode.id"
          type="button"
          class="mode-chip"
          :class="{
            'is-default': mode.id === defaultMode,
            'is-off': !isEnabled(mode.id)
          }"
          :aria-pressed="isEnabled(mode.id)"
          :disabled="disabled || !isMultiMode || isLastEnabled(mode.id)"
          @click="setModes([mode.id], !isEnabled(mode.id))"
        >
          <span class="mode-chip-check" aria-hidden="true">{{
            isEnabled(mode.id) ? "✓" : ""
          }}</span>
          <span>{{ mode.name }}</span>
          <span v-if="mode.id === defaultMode" class="mode-chip-tag">{{
            t("defaultTag")
          }}</span>
        </button>
      </div>
    </div>

    <div v-if="modeOptions.length > 1" class="default-mode-row">
      <span class="selection-label">{{ t("defaultMode") }}</span>
      <PopupSelect
        v-model="defaultMode"
        class="default-mode-select"
        :options="modeOptions"
        :accessible-label="t('defaultMode')"
        :disabled="disabled"
        :menu-z-index="1200"
      />
    </div>
  </div>
</template>

<style scoped>
.selection-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
.modes-overview {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
.modes-overview-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
}
.modes-overview-count {
  color: var(--text-tertiary);
  font-size: 0.785714rem;
}
.mode-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.mode-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 4px 10px;
  border: 1px solid var(--accent);
  border-radius: 999px;
  background: var(--surface-main);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.821429rem;
  font-weight: 560;
  cursor: pointer;
}
.mode-chip:hover:not(:disabled) {
  background: var(--surface-hover);
}
.mode-chip:disabled {
  cursor: default;
}
.mode-chip.is-off {
  border-color: var(--theme-line);
  color: var(--text-tertiary);
  font-weight: 500;
}
.mode-chip-check {
  display: inline-block;
  width: 0.8em;
  color: var(--accent);
  font-size: 0.75rem;
  text-align: center;
}
.mode-chip-tag {
  padding: 0 5px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 0.714286rem;
  font-weight: 620;
}
.default-mode-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 12px;
  padding-top: 10px;
  border-top: 1px solid var(--theme-line-soft);
}
.default-mode-select {
  flex: 0 1 240px;
  min-width: 160px;
}
.selection-label {
  color: var(--text-secondary);
  font-size: 0.821429rem;
  font-weight: 620;
}
</style>
