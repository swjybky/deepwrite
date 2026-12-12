<script setup lang="ts">
import type { DwPreset } from "@deepwrite/contracts/renderer";
import { computed, ref, watch } from "vue";
import { groupDwPresetModes, toggleDwPresetModes } from "./dwPresetMember";
import { dwPresetMemberT } from "./dwPresetMemberLabels";
import PopupSelect from "./PopupSelect.vue";

const t = dwPresetMemberT;

const FOLLOW = "@follow";
const NONE = "@none";

const defaultMode = defineModel<string>("defaultMode", { required: true });
/** Modes the main agent may route to; undefined means every mode. */
const enabledModes = defineModel<string[] | undefined>("enabledModes", {
  required: true
});
const overrides = defineModel<Record<string, string | null>>("overrides", {
  required: true
});
const props = defineProps<{
  preset: DwPreset;
  disabled: boolean;
}>();

const hasOverrides = computed(() => Object.keys(overrides.value).length > 0);
const expanded = ref(hasOverrides.value);

watch(
  () => props.preset.id,
  () => {
    expanded.value = hasOverrides.value;
  }
);

const isMultiMode = computed(() => props.preset.modes.length > 1);

const enabledSet = computed(
  () => new Set(enabledModes.value ?? props.preset.modes.map(({ id }) => id))
);
const enabledCount = computed(
  () => props.preset.modes.filter(({ id }) => enabledSet.value.has(id)).length
);
const modeGroups = computed(() => groupDwPresetModes(props.preset.modes));
const showGroupHeads = computed(() =>
  modeGroups.value.some((group) => group.prefix !== null)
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

function groupAllEnabled(modes: readonly { id: string }[]): boolean {
  return modes.every(({ id }) => isEnabled(id));
}

function toggleGroup(modes: readonly { id: string }[]): void {
  setModes(
    modes.map(({ id }) => id),
    !groupAllEnabled(modes)
  );
}

const modeOptions = computed(() =>
  props.preset.modes
    .filter(({ id }) => enabledSet.value.has(id))
    .map((mode) => ({ value: mode.id, label: mode.name }))
);

const defaultModeName = computed(
  () =>
    props.preset.modes.find((mode) => mode.id === defaultMode.value)?.name ??
    defaultMode.value
);

const preferencesSummary = computed(() => {
  const overrideCount = Object.keys(overrides.value).length;
  const overrideSummary =
    overrideCount > 0
      ? t("overridesCustomCountSummary", { arg0: overrideCount })
      : t("overridesFollowModeSummary");
  return t("defaultPreferencesSummary", {
    arg0: defaultModeName.value,
    arg1: overrideSummary
  });
});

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
      <p class="selection-hint">
        {{
          isMultiMode
            ? t("includedModesHintMulti")
            : t("includedModesHintSingle")
        }}
      </p>
      <div class="mode-groups">
        <div
          v-for="group in modeGroups"
          :key="group.prefix ?? ''"
          class="mode-group"
        >
          <div v-if="showGroupHeads && isMultiMode" class="mode-group-head">
            <span class="mode-group-name">{{
              group.prefix ?? t("modeGroupOther")
            }}</span>
            <button
              type="button"
              class="mode-group-toggle"
              :aria-label="
                t('modeGroupToggleLabel', {
                  arg0: group.prefix ?? t('modeGroupOther'),
                  arg1: groupAllEnabled(group.modes)
                    ? t('modeGroupClear')
                    : t('modeGroupSelectAll')
                })
              "
              :disabled="disabled"
              @click="toggleGroup(group.modes)"
            >
              {{
                groupAllEnabled(group.modes)
                  ? t("modeGroupClear")
                  : t("modeGroupSelectAll")
              }}
            </button>
          </div>
          <div class="mode-chips">
            <button
              v-for="mode in group.modes"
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
      </div>
    </div>

    <div class="preferences-disclosure" :class="{ 'is-open': expanded }">
      <button
        type="button"
        class="preferences-toggle"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        <span class="preferences-toggle-left">
          <span class="preferences-chevron" aria-hidden="true">▸</span>
          <span class="preferences-label">{{ t("defaultPreferences") }}</span>
        </span>
        <span class="preferences-summary">{{ preferencesSummary }}</span>
      </button>

      <div v-if="expanded" class="preferences-body">
        <div class="selection-field">
          <span class="selection-label">{{ t("defaultMode") }}</span>
          <PopupSelect
            v-model="defaultMode"
            :options="modeOptions"
            :accessible-label="t('defaultMode')"
            :disabled="disabled"
            :menu-z-index="1200"
          />
          <p class="selection-hint">{{ t("defaultModeHint") }}</p>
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
.mode-groups {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}
.mode-group {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
}
.mode-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.mode-group-name {
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 0.785714rem;
  font-weight: 620;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mode-group-toggle {
  padding: 2px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-size: 0.785714rem;
  cursor: pointer;
}
.mode-group-toggle:hover:not(:disabled) {
  background: var(--surface-hover);
}
.mode-group-toggle:disabled {
  color: var(--text-tertiary);
  cursor: default;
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
.preferences-disclosure {
  padding-top: 10px;
  border-top: 1px solid var(--theme-line-soft);
}
.preferences-toggle {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
  width: calc(100% + 16px);
  margin: -4px -8px;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.preferences-toggle:hover {
  background: var(--surface-hover);
}
.preferences-toggle-left {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.preferences-chevron {
  display: inline-block;
  color: var(--text-tertiary);
  font-size: 0.785714rem;
  transition: transform 150ms ease;
}
.preferences-disclosure.is-open .preferences-chevron {
  transform: rotate(90deg);
}
.preferences-label {
  color: var(--text-secondary);
  font-size: 0.821429rem;
  font-weight: 620;
}
.preferences-summary {
  overflow: hidden;
  color: var(--text-tertiary);
  font-size: 0.785714rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.preferences-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  margin-top: 10px;
  padding-top: 12px;
  border-top: 1px dashed var(--theme-line-soft);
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
