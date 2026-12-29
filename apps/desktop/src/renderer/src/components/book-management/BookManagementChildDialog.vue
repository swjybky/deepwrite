<script setup lang="ts">
import { ref, useId } from "vue";
import { trapFocus } from "../../composables/useDialogKeyboard";
import { createScopedTranslator } from "../../i18n";
import AppIcon from "../AppIcon.vue";

defineProps<{ title: string; pending: boolean; confirm?: boolean }>();
const emit = defineEmits<{ close: []; submit: [] }>();
const titleId = useId();
const form = ref<HTMLElement | null>(null);
const t = createScopedTranslator("components.plotStructureDialog");
</script>

<template>
  <Teleport to="body">
    <div
      class="dialog-backdrop book-management-child"
      @mousedown.self="!pending && emit('close')"
      @keydown.esc.stop="!pending && emit('close')"
    >
      <form
        ref="form"
        class="workspace-dialog"
        @keydown.tab="trapFocus($event, form)"
        :role="confirm ? 'alertdialog' : 'dialog'"
        aria-modal="true"
        :aria-labelledby="titleId"
        @submit.prevent="!pending && emit('submit')"
      >
        <header>
          <h2 :id="titleId">{{ title }}</h2>
          <button
            class="dialog-close"
            type="button"
            :aria-label="t('close')"
            :disabled="pending"
            @click="emit('close')"
          >
            <AppIcon name="close" :size="16" />
          </button>
        </header>
        <div class="dialog-content">
          <slot />
        </div>
        <footer class="dialog-actions">
          <slot name="actions" />
        </footer>
      </form>
    </div>
  </Teleport>
</template>

<style scoped>
.dialog-backdrop.book-management-child {
  z-index: 2250;
  background: transparent;
  backdrop-filter: none;
}
.dialog-content {
  min-height: 0;
}
.dialog-actions {
  flex: none;
  margin: 0;
  padding: 14px 22px 18px;
  border-top: 1px solid var(--theme-line-soft);
}
</style>
