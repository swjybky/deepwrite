<script setup lang="ts" generic="T">
import { computed, ref, watch } from "vue";
import { createScopedTranslator } from "../i18n";

const t = createScopedTranslator("components.settingsPage.pager");
const props = defineProps<{ items: readonly T[] }>();
const pageSize = 20;
const page = ref(1);
const pages = computed(() =>
  Math.max(1, Math.ceil(props.items.length / pageSize))
);
const visible = computed(() =>
  props.items.slice((page.value - 1) * pageSize, page.value * pageSize)
);
watch(pages, (count) => {
  if (page.value > count) page.value = count;
});
</script>

<template>
  <slot :visible="visible" />
  <div v-if="pages > 1" class="list-pager">
    <span>{{ t("total", { count: items.length }) }}</span>
    <button
      class="voice-button"
      type="button"
      :disabled="page === 1"
      @click="page--"
    >
      {{ t("previous") }}
    </button>
    <span aria-live="polite">{{ page }} / {{ pages }}</span>
    <button
      class="voice-button"
      type="button"
      :disabled="page === pages"
      @click="page++"
    >
      {{ t("next") }}
    </button>
  </div>
</template>

<style scoped src="./voice-settings.css"></style>
<style scoped>
.list-pager {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 18px 8px;
  color: var(--text-secondary);
  font-size: 0.857143rem;
}
</style>
