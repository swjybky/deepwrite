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

<style scoped src="./voice-settings.css"></style>
<style scoped>
.voice-panel-tabs {
  margin-bottom: 22px;
}
</style>
