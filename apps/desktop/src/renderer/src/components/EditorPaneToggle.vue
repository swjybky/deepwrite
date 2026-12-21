<script setup lang="ts">
import { createScopedTranslator } from "../i18n";
import AppIcon from "./AppIcon.vue";
import WorkspacePaneLayoutToggle from "./WorkspacePaneLayoutToggle.vue";
import WorkGraphToggleButton from "./work-graphs/WorkGraphToggleButton.vue";

const t = createScopedTranslator("components.editorPaneToggle");

defineProps<{
  rightPane?: boolean;
  rightPaneCollapsed?: boolean;
}>();
const emit = defineEmits<{ collapse: []; toggleRight: [] }>();
</script>

<template>
  <div v-if="rightPane !== false" class="editor-pane-toggle-group">
    <WorkspacePaneLayoutToggle />
    <button
      class="icon-button"
      type="button"
      :aria-label="t('collapseTextPane')"
      @click="emit('collapse')"
    >
      <AppIcon name="panel-right" :size="18" />
    </button>
  </div>
  <div v-else-if="rightPaneCollapsed" class="editor-pane-toggle-group">
    <WorkGraphToggleButton />
    <WorkspacePaneLayoutToggle />
    <button
      class="icon-button"
      type="button"
      :aria-label="t('expandAgentPane')"
      @click="emit('toggleRight')"
    >
      <AppIcon name="panel-right" :size="18" />
    </button>
  </div>
</template>

<style scoped>
.editor-pane-toggle-group {
  flex: 0 0 auto;
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
</style>
