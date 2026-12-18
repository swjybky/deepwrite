<script setup lang="ts">
import { onMounted, onBeforeUnmount } from "vue";
import { vdirT as t } from "./virtualDirectoryLabels";
defineProps<{ title: string; wide?: boolean; path?: string }>();
const emit = defineEmits<{ close: [] }>();
function key(e: KeyboardEvent) {
  if (e.key === "Escape") {
    e.stopPropagation();
    emit("close");
  }
}
onMounted(() => window.addEventListener("keydown", key, true));
onBeforeUnmount(() => window.removeEventListener("keydown", key, true));
</script>

<template>
  <Teleport to="body">
    <div class="dialog-backdrop" @mousedown.self="emit('close')">
      <section
        class="workspace-dialog vdir-dialog"
        :class="{ 'is-wide': wide }"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
      >
        <header>
          <div>
            <h2>{{ title }}</h2>
            <code v-if="path">{{ path }}</code>
          </div>
          <button
            type="button"
            class="dialog-close"
            :aria-label="t('close')"
            @click="emit('close')"
          >
            ×
          </button>
        </header>
        <div class="dialog-content">
          <slot />
          <div v-if="$slots.actions" class="dialog-actions">
            <slot name="actions" />
          </div>
        </div>
      </section>
    </div>
  </Teleport>
</template>
<style scoped>
.vdir-dialog {
  width: min(560px, 92vw);
  height: auto;
  max-height: 88vh;
}
.vdir-dialog.is-wide {
  width: min(1020px, 94vw);
}
code {
  overflow-wrap: anywhere;
  user-select: text;
  font-size: 0.85rem;
  color: var(--text-secondary);
}
.dialog-content {
  overflow: auto;
  min-height: 0;
}
</style>
