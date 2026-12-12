<script setup lang="ts">
import { createScopedTranslator } from "../i18n";
import AppIcon from "./AppIcon.vue";

const t = createScopedTranslator("components.longBookActionMenu");

defineProps<{
  title: string;
  pending?: boolean | undefined;
}>();
const emit = defineEmits<{ rename: [] }>();
</script>

<template>
  <div class="book-management-name">
    <span class="book-management-name-meta">
      <AppIcon name="book" :size="14" class="book-management-name-icon" />
      <span>{{ t("bookTitle") }}</span>
    </span>
    <strong class="book-management-name-value" :title="title">{{
      title
    }}</strong>
    <button
      class="book-management-name-action"
      type="button"
      :disabled="pending"
      @click="emit('rename')"
    >
      <AppIcon name="edit" :size="13" />
      <span>{{ t("rename") }}</span>
    </button>
  </div>
</template>

<style scoped>
.book-management-name {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 9px 22px;
  border-bottom: 1px solid var(--theme-line-soft);
  background: color-mix(in srgb, var(--surface-muted) 65%, var(--surface-main));
  color: var(--text-secondary);
  font-size: 0.857143rem;
}

.book-management-name-meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-tertiary);
  font-size: 0.785714rem;
  font-weight: 560;
  white-space: nowrap;
  user-select: none;
}

.book-management-name-icon {
  flex: none;
  color: var(--text-tertiary);
}

.book-management-name-value {
  min-width: 0;
  overflow: hidden;
  color: var(--text-primary);
  font-size: 0.928571rem;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.book-management-name-action {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 5px;
  min-height: 28px;
  padding: 0 11px;
  border: 1px solid color-mix(in srgb, var(--accent) 28%, transparent);
  border-radius: 8px;
  background: var(--accent-soft);
  color: var(--accent);
  font: inherit;
  font-size: 0.785714rem;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease;
}

.book-management-name-action:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--accent) 48%, transparent);
  background: color-mix(in srgb, var(--accent) 16%, var(--surface-main));
}

.book-management-name-action:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.book-management-name-action:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}
</style>
