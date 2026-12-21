<script setup lang="ts">
import type { WorkspacePaneLayout } from "@deepwrite/contracts";
import { computed, inject } from "vue";
import {
  WORKSPACE_PANE_LAYOUT_OPTIONS,
  workspacePaneLayoutControlKey
} from "../composables/workspacePaneLayoutControl";
import { createScopedTranslator } from "../i18n";
import AppIcon from "./AppIcon.vue";

const t = createScopedTranslator("foundation");
const control = inject(workspacePaneLayoutControlKey, null);

const currentLayout = computed<WorkspacePaneLayout>(
  () => control?.layout.value ?? "agent-editor"
);
const options = computed(() =>
  WORKSPACE_PANE_LAYOUT_OPTIONS.map((option) => {
    const label = t(option.labelKey);
    return {
      value: option.value,
      icon: option.icon,
      label,
      tooltip: t("layoutTooltip", { current: label })
    };
  })
);

function selectLayout(value: WorkspacePaneLayout): void {
  if (control && value !== currentLayout.value) {
    control.setLayout(value);
  }
}
</script>

<template>
  <div
    v-if="control"
    class="workspace-pane-layout-switcher"
    role="group"
    :aria-label="t('layoutLabel')"
    data-testid="workspace-pane-layout-toggle"
  >
    <button
      v-for="option in options"
      :key="option.value"
      class="workspace-pane-layout-button"
      :class="{ 'is-active': option.value === currentLayout }"
      type="button"
      :aria-label="option.label"
      :aria-pressed="option.value === currentLayout"
      :title="option.tooltip"
      :data-layout-option="option.value"
      @click="selectLayout(option.value)"
    >
      <AppIcon :name="option.icon" :size="18" />
    </button>
  </div>
</template>

<style scoped>
.workspace-pane-layout-switcher {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
  padding: 2px;
  border-radius: 7px;
  background: var(--surface-hover);
  -webkit-app-region: no-drag;
}

.workspace-pane-layout-button {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text-secondary);
  opacity: 0.72;
  cursor: pointer;
  transition:
    background-color 120ms ease,
    color 120ms ease,
    opacity 120ms ease,
    box-shadow 120ms ease;
}

.workspace-pane-layout-button:hover {
  color: var(--text-primary);
  opacity: 1;
}

.workspace-pane-layout-button.is-active {
  background: var(--surface-main);
  color: var(--text-primary);
  opacity: 1;
  box-shadow: 0 1px 2px
    color-mix(in srgb, var(--theme-foreground, #181a1c) 10%, transparent);
}

.workspace-pane-layout-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

:global(html[data-theme="dark"] .workspace-pane-layout-button.is-active) {
  background: var(--surface-selected);
  box-shadow: 0 1px 2px
    color-mix(in srgb, var(--theme-background, #000000) 45%, transparent);
}
</style>
