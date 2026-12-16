<script setup lang="ts">
import { computed } from "vue";
import type { EditorToolbarVisibility } from "@deepwrite/contracts";
import { createScopedTranslator } from "../i18n";
import AppIcon from "./AppIcon.vue";

const t = createScopedTranslator("components.editorTextTools");

const props = defineProps<{
  canUndo: boolean;
  canRedo: boolean;
  disabled?: boolean;
  findPanelOpen: boolean;
  findPanelMode: "find" | "replace";
  versionVisible?: boolean;
  formatVisible?: boolean;
  formatDisabled?: boolean;
  formatLabel?: string | undefined;
  floatVisible?: boolean;
  floatActive?: boolean;
  floatDisabled?: boolean;
  visibility?: Partial<EditorToolbarVisibility> | undefined;
}>();
const emit = defineEmits<{
  undo: [];
  redo: [];
  toggleFind: [mode: "find" | "replace"];
  format: [];
  versions: [];
  float: [];
}>();

const showUndo = computed(() => props.visibility?.undo ?? true);
const showRedo = computed(() => props.visibility?.redo ?? true);
const showFind = computed(() => props.visibility?.find ?? true);
const showReplace = computed(() => props.visibility?.replace ?? true);
const showVersions = computed(
  () => Boolean(props.versionVisible) && (props.visibility?.versions ?? true)
);
const showFormat = computed(
  () => Boolean(props.formatVisible) && (props.visibility?.format ?? true)
);
const showFloat = computed(
  () => Boolean(props.floatVisible) && (props.visibility?.float ?? true)
);
</script>

<template>
  <button
    v-if="showUndo"
    class="text-tool-button"
    type="button"
    :aria-label="t('undo')"
    :title="t('undoCtrlZ')"
    :disabled="!canUndo"
    @mousedown.prevent
    @click="emit('undo')"
  >
    <AppIcon name="undo" :size="16" />
  </button>
  <button
    v-if="showRedo"
    class="text-tool-button"
    type="button"
    :aria-label="t('redo')"
    :title="t('redoCtrlShiftZ')"
    :disabled="!canRedo"
    @mousedown.prevent
    @click="emit('redo')"
  >
    <AppIcon name="redo" :size="16" />
  </button>
  <button
    v-if="showFind"
    class="text-tool-button"
    :class="{ 'is-active': findPanelOpen && findPanelMode === 'find' }"
    type="button"
    :aria-label="t('find')"
    :title="t('findCtrlF')"
    :disabled="disabled"
    :aria-pressed="findPanelOpen && findPanelMode === 'find'"
    @mousedown.prevent
    @click="emit('toggleFind', 'find')"
  >
    <AppIcon name="search" :size="16" />
  </button>
  <button
    v-if="showReplace"
    class="text-tool-button"
    :class="{ 'is-active': findPanelOpen && findPanelMode === 'replace' }"
    type="button"
    :aria-label="t('replace')"
    :title="t('replaceFCtrlH')"
    :disabled="disabled"
    :aria-pressed="findPanelOpen && findPanelMode === 'replace'"
    @mousedown.prevent
    @click="emit('toggleFind', 'replace')"
  >
    <AppIcon name="replace" :size="16" />
  </button>
  <button
    v-if="showVersions"
    class="text-tool-button"
    type="button"
    :aria-label="t('versions')"
    :title="t('versions')"
    @mousedown.prevent
    @click="emit('versions')"
  >
    <AppIcon name="history" :size="16" />
  </button>
  <slot name="manual-edit" />
  <button
    v-if="showFormat"
    class="text-tool-button"
    type="button"
    :aria-label="formatLabel ?? t('formatManuscript')"
    :title="formatLabel ?? t('formatManuscript')"
    :disabled="formatDisabled"
    @mousedown.prevent
    @click="emit('format')"
  >
    <AppIcon name="wand" :size="16" />
  </button>
  <button
    v-if="showFloat"
    class="text-tool-button"
    :class="{ 'is-active': floatActive }"
    type="button"
    :aria-label="t('floatDocument')"
    :title="
      floatActive ? t('focusFloatingDocument') : t('floatCurrentDocument')
    "
    :aria-pressed="Boolean(floatActive)"
    :disabled="floatDisabled"
    @mousedown.prevent
    @click="emit('float')"
  >
    <AppIcon name="float-window" :size="16" />
  </button>
</template>

<style scoped>
.text-tool-button {
  display: grid;
  place-items: center;
  width: 27px;
  height: 27px;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  flex-shrink: 0;
}
.text-tool-button:hover {
  background: var(--surface-hover);
  color: var(--neutral-solid);
}
.text-tool-button.is-active {
  background: var(--surface-selected);
  color: var(--accent);
}
.text-tool-button:disabled {
  color: var(--text-tertiary);
  cursor: default;
  opacity: 0.42;
}
.text-tool-button:disabled:hover {
  background: transparent;
  color: var(--text-tertiary);
}
.text-tool-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
