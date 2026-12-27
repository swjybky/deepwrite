<script setup lang="ts" generic="T extends string">
import { useId } from "vue";
import type { SettingsTab } from "./settingsCategories";

const props = defineProps<{ label: string; tabs: readonly SettingsTab<T>[] }>();
const active = defineModel<T>({ required: true });
const id = useId();

function move(event: KeyboardEvent, index: number, step: number) {
  const next = (index + step + props.tabs.length) % props.tabs.length;
  const button = event.currentTarget as HTMLButtonElement;
  const target = button.parentElement?.querySelectorAll("button")[next];
  target?.focus();
  target?.click();
}
</script>

<template>
  <div class="voice-panel-tabs" role="tablist" :aria-label="label">
    <button
      v-for="(tab, index) in tabs"
      :id="`${id}-${tab.id}`"
      :key="tab.id"
      class="voice-panel-tab"
      :class="{ 'is-active': tab.id === active }"
      type="button"
      role="tab"
      :aria-controls="id"
      :aria-selected="tab.id === active"
      :tabindex="tab.id === active ? 0 : -1"
      @click="active = tab.id"
      @keydown.left.prevent="move($event, index, -1)"
      @keydown.right.prevent="move($event, index, 1)"
    >
      {{ tab.label }}
    </button>
  </div>
  <div :id="id" role="tabpanel" :aria-labelledby="`${id}-${active}`">
    <slot />
  </div>
</template>

<style scoped>
.voice-panel-tabs {
  display: inline-flex;
  max-width: 100%;
  gap: 3px;
  margin-bottom: 22px;
  padding: 3px;
  overflow-x: auto;
  border: 1px solid var(--theme-line-soft);
  border-radius: 999px;
  background: var(--surface-muted);
}

.voice-panel-tab {
  flex: none;
  min-height: 30px;
  padding: 5px 18px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.928571rem;
  font-weight: 560;
  cursor: pointer;
  transition:
    background-color 170ms ease,
    color 170ms ease,
    box-shadow 170ms ease;
}

.voice-panel-tab:hover:not(.is-active) {
  background: color-mix(in srgb, var(--surface-main) 55%, transparent);
  color: var(--text-primary);
}

.voice-panel-tab.is-active {
  background: var(--surface-main);
  color: var(--text-primary);
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.12);
}

.voice-panel-tab:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

@media (prefers-reduced-motion: reduce) {
  .voice-panel-tab {
    transition: none;
  }
}
</style>
