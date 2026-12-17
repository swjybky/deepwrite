<script setup lang="ts">
import { computed, inject } from "vue";
import { graphQuickEntryKey } from "../../utils/workGraphView";
import AppIcon from "../AppIcon.vue";
import { t } from "./messages";

const entry = inject(graphQuickEntryKey, null);

const visible = computed(() => Boolean(entry?.available.value));
const isOpen = computed(() => Boolean(entry?.open.value));
const hasPendingPatch = computed(() => Boolean(entry?.hasPendingPatch.value));

const tooltip = computed(() => {
  if (isOpen.value) {
    return hasPendingPatch.value
      ? t("toggleClosePendingTooltip")
      : t("toggleCloseTooltip");
  }
  return hasPendingPatch.value
    ? t("toggleOpenPendingTooltip")
    : t("toggleOpenTooltip");
});

function handleClick(event: MouseEvent): void {
  entry?.toggle(event.shiftKey ? "floating" : "docked");
}

function handleContextMenu(): void {
  entry?.toggle("floating");
}
</script>

<template>
  <button
    v-if="visible"
    class="work-graph-toggle-button"
    :class="{ 'is-active': isOpen }"
    type="button"
    :aria-label="t('title')"
    :aria-pressed="isOpen"
    :title="tooltip"
    data-testid="work-graph-toggle-button"
    @click="handleClick"
    @contextmenu.prevent="handleContextMenu"
  >
    <AppIcon name="graph" :size="16" />
    <span
      v-if="hasPendingPatch"
      class="work-graph-pending-dot"
      aria-hidden="true"
    />
  </button>
</template>

<style scoped>
.work-graph-toggle-button {
  position: relative;
  display: inline-grid;
  place-items: center;
  width: 30px;
  height: 30px;
  min-height: 30px;
  padding: 0;
  flex: 0 0 auto;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.work-graph-toggle-button:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.work-graph-toggle-button.is-active {
  background: var(--surface-selected, #e7e7e4);
  color: var(--text-primary, #26292d);
}

.work-graph-toggle-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.work-graph-pending-dot {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--accent);
  box-shadow: 0 0 0 1.5px var(--surface-main);
  pointer-events: none;
}
</style>
