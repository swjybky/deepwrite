<script setup lang="ts">
import { computed } from "vue";
import type { LongWorkspaceIndexSnapshot } from "@deepwrite/contracts";
import { createScopedTranslator } from "../i18n";
import AppIcon from "./AppIcon.vue";

const t = createScopedTranslator("components.longChapterPlotBinding");
const props = defineProps<{
  chapterCardId: string;
  snapshot: LongWorkspaceIndexSnapshot;
  editable: boolean;
  disabled?: boolean;
}>();
const emit = defineEmits<{ edit: [] }>();
const chapter = computed(() =>
  props.snapshot.plot.chapterCards.find(({ id }) => id === props.chapterCardId)
);
const label = computed(
  () =>
    props.snapshot.plot.arcs.find(
      ({ id }) => id === chapter.value?.primaryArcId
    )?.title ?? t("unlinked")
);
</script>

<template>
  <button
    v-if="chapter && editable"
    type="button"
    class="chapter-plot-chip"
    :class="{ 'is-unlinked': !chapter.primaryArcId }"
    :disabled="disabled"
    :title="`${t('primaryPlotPoint')}：${label}`"
    @click="emit('edit')"
  >
    <AppIcon name="history" :size="13" class="chapter-plot-chip-icon" />
    <span class="chapter-plot-chip-label">{{ label }}</span>
    <AppIcon name="chevron" :size="12" class="chapter-plot-chip-caret" />
  </button>
  <span
    v-else-if="chapter"
    class="chapter-plot-chip"
    :class="{ 'is-unlinked': !chapter.primaryArcId }"
    :title="`${t('primaryPlotPoint')}：${label}`"
  >
    <AppIcon name="history" :size="13" class="chapter-plot-chip-icon" />
    <span class="chapter-plot-chip-label">{{ label }}</span>
  </span>
</template>

<style scoped>
.chapter-plot-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  min-height: 26px;
  padding: 3px 10px 3px 8px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 7px;
  background: var(--surface-muted);
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.785714rem;
  line-height: 1.4;
  text-align: left;
  transition:
    background 140ms ease,
    border-color 140ms ease,
    color 140ms ease;
}

.chapter-plot-chip-icon,
.chapter-plot-chip-caret {
  flex: 0 0 auto;
  color: var(--text-tertiary);
  transition: color 140ms ease;
}

.chapter-plot-chip-label {
  min-width: 0;
  white-space: normal;
  overflow-wrap: anywhere;
}

.chapter-plot-chip.is-unlinked {
  border-style: dashed;
  border-color: var(--theme-line);
  background: transparent;
  color: var(--text-tertiary);
}

button.chapter-plot-chip {
  cursor: pointer;
}

button.chapter-plot-chip:hover:not(:disabled) {
  border-color: var(--theme-line);
  background: var(--surface-hover);
  color: var(--text-primary);
}

button.chapter-plot-chip:hover:not(:disabled) .chapter-plot-chip-icon,
button.chapter-plot-chip:hover:not(:disabled) .chapter-plot-chip-caret {
  color: var(--text-secondary);
}

button.chapter-plot-chip.is-unlinked:hover:not(:disabled) {
  background: var(--surface-muted);
  color: var(--text-secondary);
}

button.chapter-plot-chip:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent) 45%, transparent);
  outline-offset: 1px;
}

button.chapter-plot-chip:disabled {
  cursor: default;
  opacity: 0.5;
}
</style>
