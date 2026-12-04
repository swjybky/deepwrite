<script setup lang="ts">
import { onBeforeUnmount, onMounted, useId } from "vue";
import { dwPresetT as t } from "./dwPresetLabels";

defineProps<{ title: string; lede?: string; width?: number }>();
const emit = defineEmits<{ close: [] }>();
const titleId = useId();

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") emit("close");
}
onMounted(() => document.addEventListener("keydown", onKeydown));
onBeforeUnmount(() => document.removeEventListener("keydown", onKeydown));
</script>

<template>
  <Teleport to="body">
    <div class="dialog-backdrop" @mousedown.self="emit('close')">
      <section
        class="workspace-dialog dw-dialog"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        :style="{ width: `min(${width ?? 480}px, calc(100vw - 48px))` }"
      >
        <header>
          <div>
            <h2 :id="titleId">{{ title }}</h2>
            <p v-if="lede" class="dw-dialog-lede">{{ lede }}</p>
          </div>
          <button
            class="dialog-close"
            type="button"
            :aria-label="t('close')"
            @click="emit('close')"
          >
            ×
          </button>
        </header>
        <div class="dialog-content dw-dialog-body"><slot /></div>
        <footer v-if="$slots.actions" class="dialog-actions">
          <slot name="actions" />
        </footer>
      </section>
    </div>
  </Teleport>
</template>
