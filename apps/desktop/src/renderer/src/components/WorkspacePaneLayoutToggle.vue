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

const [AGENT_FIRST_OPTION, EDITOR_FIRST_OPTION] = WORKSPACE_PANE_LAYOUT_OPTIONS;

const currentLayout = computed<WorkspacePaneLayout>(
  () => control?.layout.value ?? "agent-editor"
);
const currentOption = computed(() =>
  currentLayout.value === "editor-agent"
    ? EDITOR_FIRST_OPTION
    : AGENT_FIRST_OPTION
);
const nextOption = computed(() =>
  currentLayout.value === "editor-agent"
    ? AGENT_FIRST_OPTION
    : EDITOR_FIRST_OPTION
);
const switchLabel = computed(() =>
  t("layoutSwitchAction", { next: t(nextOption.value.labelKey) })
);

function toggleLayout(): void {
  control?.setLayout(nextOption.value.value);
}
</script>

<template>
  <button
    v-if="control"
    class="icon-button workspace-pane-layout-toggle"
    type="button"
    :aria-label="switchLabel"
    :title="switchLabel"
    :data-layout="currentLayout"
    data-testid="workspace-pane-layout-toggle"
    @click="toggleLayout"
  >
    <AppIcon :name="currentOption.icon" :size="18" />
  </button>
</template>

<style scoped>
.workspace-pane-layout-toggle:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
</style>
