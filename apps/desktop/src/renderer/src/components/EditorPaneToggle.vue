<script setup lang="ts">
import { createScopedTranslator } from "../i18n";
import AppIcon from "./AppIcon.vue";
import WorkGraphToggleButton from "./work-graphs/WorkGraphToggleButton.vue";

const t = createScopedTranslator("components.editorPaneToggle");

defineProps<{
  rightPane?: boolean;
  rightPaneCollapsed?: boolean;
}>();
const emit = defineEmits<{ collapse: []; toggleRight: [] }>();
</script>

<template>
  <button
    v-if="rightPane !== false"
    class="icon-button editor-pane-toggle"
    type="button"
    :aria-label="t('collapseTextPane')"
    :title="t('collapseTextPane')"
    @click="emit('collapse')"
  >
    <AppIcon name="panel-right" :size="18" />
  </button>
  <div v-else-if="rightPaneCollapsed" class="editor-pane-toggle-group">
    <WorkGraphToggleButton />
    <button
      class="icon-button"
      type="button"
      :aria-label="t('expandAgentPane')"
      :title="t('expandAgentPane')"
      @click="emit('toggleRight')"
    >
      <AppIcon name="panel-right" :size="18" />
    </button>
  </div>
</template>

<style scoped>
.editor-pane-toggle,
.editor-pane-toggle-group {
  flex: 0 0 auto;
  margin-left: auto;
}

.editor-pane-toggle-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
</style>
