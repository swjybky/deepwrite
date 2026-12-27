<script setup lang="ts">
import { computed, ref } from "vue";
import { shellT as t } from "./shellLabels";

const props = defineProps<{
  page: number;
  totalPages: number;
  total: number;
  loading: boolean;
}>();
const emit = defineEmits<{ change: [page: number] }>();

const root = ref<HTMLElement>();
const pages = computed(() => Math.max(1, props.totalPages));

/** The list scrolls inside its nearest `[data-plaza-scroll]` ancestor. */
function go(page: number): void {
  const next = Math.min(Math.max(1, page), pages.value);
  if (next === props.page || props.loading) return;
  emit("change", next);
  root.value?.closest("[data-plaza-scroll]")?.scrollTo({ top: 0 });
}
</script>

<template>
  <nav
    v-if="total > 0"
    ref="root"
    class="plaza-pagination"
    :aria-label="t('pagination')"
  >
    <span>{{ t("total", { total }) }}</span>
    <div v-if="pages > 1">
      <button type="button" :disabled="loading || page <= 1" @click="go(1)">
        {{ t("first") }}
      </button>
      <button
        type="button"
        :disabled="loading || page <= 1"
        @click="go(page - 1)"
      >
        {{ t("previous") }}
      </button>
      <strong aria-current="page">{{ t("pageOf", { page, pages }) }}</strong>
      <button
        type="button"
        :disabled="loading || page >= pages"
        @click="go(page + 1)"
      >
        {{ t("next") }}
      </button>
      <button
        type="button"
        :disabled="loading || page >= pages"
        @click="go(pages)"
      >
        {{ t("last") }}
      </button>
    </div>
  </nav>
</template>

<style scoped>
.plaza-pagination {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 14px;
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--theme-line-soft);
  color: var(--text-tertiary);
  font-size: 12px;
}
.plaza-pagination > div {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px;
}
.plaza-pagination strong {
  min-width: 88px;
  color: var(--text-secondary);
  font-weight: 600;
  text-align: center;
}
.plaza-pagination button {
  border: 1px solid var(--theme-line);
  border-radius: 9px;
  padding: 7px 11px;
  color: var(--text-primary);
  background: var(--surface-raised);
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}
.plaza-pagination button:hover:not(:disabled) {
  background: var(--surface-hover);
}
.plaza-pagination button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
</style>
