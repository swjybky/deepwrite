<script setup lang="ts">
import { ref } from "vue";
import { useWorkGraphStore } from "../../stores/workGraphStore";
import WorkGraphWorkspace from "./WorkGraphWorkspace.vue";
import { t } from "./messages";
const store = useWorkGraphStore();
const x = ref(Math.max(10, innerWidth * 0.2)),
  y = ref(68);
let offset: { x: number; y: number } | null = null;
function start(e: PointerEvent) {
  if (e.button !== 0) return;
  offset = { x: e.clientX - x.value, y: e.clientY - y.value };
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function move(e: PointerEvent) {
  if (!offset) return;
  x.value = Math.max(0, Math.min(innerWidth - 180, e.clientX - offset.x));
  y.value = Math.max(0, Math.min(innerHeight - 50, e.clientY - offset.y));
}
</script>
<template>
  <section
    class="floating-work-graph-window"
    :style="{ left: x + 'px', top: y + 'px' }"
    :aria-label="t('title')"
  >
    <header
      @pointerdown="start"
      @pointermove="move"
      @lostpointercapture="offset = null"
    >
      {{ store.activeDocument?.title || t("title")
      }}<button
        :aria-label="t('close')"
        @pointerdown.stop
        @click="store.closeFloating()"
      >
        ×
      </button>
    </header>
    <WorkGraphWorkspace floating />
  </section>
</template>
<style scoped>
.floating-work-graph-window {
  position: fixed;
  z-index: 80;
  width: min(840px, 75vw);
  height: min(640px, 75vh);
  min-width: 350px;
  min-height: 260px;
  max-width: 100vw;
  max-height: 100vh;
  resize: both;
  overflow: hidden;
  display: grid;
  grid-template-rows: 34px minmax(0, 1fr);
  background: var(--surface-raised);
  color: var(--text-primary);
  border: 1px solid var(--theme-line);
  box-shadow: 0 16px 48px
    color-mix(in srgb, var(--text-primary) 14%, transparent);
  border-radius: 12px;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px;
  cursor: move;
  user-select: none;
  border-bottom: 1px solid var(--theme-line-soft);
  font-size: 0.88rem;
  font-weight: 600;
}
button {
  color: inherit;
  border: 0;
  background: none;
  font-size: 1.25rem;
  cursor: pointer;
}
</style>
