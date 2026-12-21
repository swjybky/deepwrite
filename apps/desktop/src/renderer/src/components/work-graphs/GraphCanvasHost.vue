<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch } from "vue";
import type {
  WorkGraphKind,
  WorkGraphPayload,
  NetworkGraphNode,
  GeoMapLocation
} from "@deepwrite/contracts/renderer";
import { useWorkGraphStore } from "../../stores/workGraphStore";
import NetworkGraphLayer from "./NetworkGraphLayer.vue";
import GeoMapLayer from "./GeoMapLayer.vue";
import { exportCanvas } from "./graphExport";
import { t } from "./messages";
const props = defineProps<{
  payload: WorkGraphPayload;
  kind?: WorkGraphKind | undefined;
  characterGroupsById?: ReadonlyMap<string, string> | undefined;
}>();
const store = useWorkGraphStore();
const svg = ref<SVGSVGElement>(),
  layer = ref<SVGGElement>();
const scale = ref(1),
  x = ref(0),
  y = ref(0);
const clamp = (n: number) => Math.max(0.35, Math.min(2.2, n));
function fit() {
  if (!svg.value || !layer.value) return;
  const { width, height } = svg.value.getBoundingClientRect(),
    bounds = layer.value.getBBox();
  if (!width || !height || (!bounds.width && !bounds.height)) return;
  scale.value = clamp(
    Math.min(width / (bounds.width + 70), height / (bounds.height + 70), 1.25)
  );
  x.value = width / 2 - scale.value * (bounds.x + bounds.width / 2);
  y.value = height / 2 - scale.value * (bounds.y + bounds.height / 2);
}
function zoom(delta: number, event?: WheelEvent) {
  const rect = svg.value!.getBoundingClientRect();
  const px = event ? event.clientX - rect.left : rect.width / 2,
    py = event ? event.clientY - rect.top : rect.height / 2;
  const next = clamp(scale.value + delta);
  x.value = px - ((px - x.value) * next) / scale.value;
  y.value = py - ((py - y.value) * next) / scale.value;
  scale.value = next;
}
let drag: {
  id: number;
  point: NetworkGraphNode | GeoMapLocation | undefined;
  startX: number;
  startY: number;
  x: number;
  y: number;
  moved: boolean;
} | null = null;
function start(e: PointerEvent) {
  if (e.button !== 0 || drag) return;
  const id = (e.target as Element)
    .closest("[data-point]")
    ?.getAttribute("data-point");
  const p = props.payload;
  const point = (p.renderer === "network" ? p.nodes : p.locations).find(
    (n) => n.id === id
  );
  const pos = point && ("position" in point ? point.position : point);
  drag = {
    id: e.pointerId,
    point,
    startX: e.clientX,
    startY: e.clientY,
    x: pos?.x ?? x.value,
    y: pos?.y ?? y.value,
    moved: false
  };
  svg.value?.setPointerCapture(e.pointerId);
}
function move(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId) return;
  const dx = e.clientX - drag.startX,
    dy = e.clientY - drag.startY;
  if (!drag.moved && Math.hypot(dx, dy) < 3) return;
  drag.moved = true;
  if (!drag.point) {
    x.value = drag.x + dx;
    y.value = drag.y + dy;
    return;
  }
  const pos = "position" in drag.point ? drag.point.position : drag.point;
  pos.x = drag.x + dx / scale.value;
  pos.y = drag.y + dy / scale.value;
  pos.pinned = true;
  store.saveDocumentDebounced();
}
function end(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId) return;
  if (!drag.moved) {
    store.selectedItem = drag.point ?? null;
    if (drag.point && e.detail === 2) store.focusNodeId = drag.point.id;
  }
  drag = null;
}
const observer = new ResizeObserver(fit);
onMounted(() => {
  observer.observe(svg.value!);
  fit();
});
onUnmounted(() => observer.disconnect());
watch(() => [store.focusNodeId, store.activeGraphId], fit, { flush: "post" });
defineExpose({
  fit,
  zoom,
  scale,
  exportImage: (name: string, png: boolean) =>
    exportCanvas(svg.value!, name, png)
});
</script>
<template>
  <svg
    ref="svg"
    class="graph-canvas"
    :aria-label="t('canvas')"
    @pointerdown="start"
    @pointermove="move"
    @pointerup="end"
    @pointercancel="drag = null"
    @wheel.prevent="zoom($event.deltaY > 0 ? -0.1 : 0.1, $event)"
    @dblclick="
      store.focusNodeId =
        store.selectedItem && 'importance' in store.selectedItem
          ? store.selectedItem.id
          : null
    "
  >
    <g
      ref="layer"
      :transform="`translate(${x} ${y}) scale(${scale})`"
      text-anchor="middle"
      font-size="14"
    >
      <NetworkGraphLayer
        v-if="payload.renderer === 'network'"
        :payload="payload"
        :kind="kind"
        :character-groups-by-id="characterGroupsById"
      />
      <GeoMapLayer v-else :payload="payload" />
    </g>
  </svg>
</template>
<style scoped>
.graph-canvas {
  width: 100%;
  height: 100%;
  display: block;
  touch-action: none;
  cursor: grab;
  user-select: none;
}
.graph-canvas:active {
  cursor: grabbing;
}
.graph-canvas :deep([data-point]),
.graph-canvas :deep(.edge),
.graph-canvas :deep(.route),
.graph-canvas :deep(.region) {
  cursor: pointer;
}
.graph-canvas :deep(text:not([stroke])) {
  paint-order: stroke;
  stroke: var(--surface-main);
  stroke-width: 4px;
  stroke-linejoin: round;
}
.graph-canvas :deep(.wg-node.is-new circle.wg-ring) {
  animation: wg-pulse 1.4s ease-out 2;
}
@keyframes wg-pulse {
  from {
    stroke-opacity: 0.9;
    stroke-width: 2;
  }
  to {
    stroke-opacity: 0;
    stroke-width: 18;
  }
}
@media (prefers-reduced-motion: reduce) {
  .graph-canvas :deep(.wg-node.is-new circle.wg-ring) {
    animation: none;
  }
}
</style>
