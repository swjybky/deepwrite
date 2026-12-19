<script setup lang="ts">
import { computed, ref, useId } from "vue";
import type {
  NetworkGraphPayload,
  NetworkGraphNode
} from "@deepwrite/contracts/renderer";
import { useWorkGraphStore } from "../../stores/workGraphStore";
const props = defineProps<{ payload: NetworkGraphPayload }>();
const store = useWorkGraphStore();
const marker = useId();
const hover = ref("");
const focus = computed(
  () =>
    hover.value ||
    (store.selectedItem && "position" in store.selectedItem
      ? store.selectedItem.id
      : "")
);
const neighbors = computed(() => {
  const ids = new Set([focus.value]);
  for (const e of props.payload.edges)
    if (e.source === focus.value || e.target === focus.value) {
      ids.add(e.source);
      ids.add(e.target);
    }
  return ids;
});
const color = {
  positive: "var(--success)",
  negative: "var(--danger)",
  complex: "var(--warning)",
  neutral: "var(--text-secondary)"
};
const radius = (n: NetworkGraphNode) => 13 + 5 * n.importance;
const groups = computed(() =>
  props.payload.groups.flatMap((g) => {
    const members = props.payload.nodes.filter((n) => n.groupId === g.id);
    if (!members.length) return [];
    const x = members.map((n) => n.position.x),
      y = members.map((n) => n.position.y);
    return [
      {
        ...g,
        x: Math.min(...x) - 76,
        y: Math.min(...y) - 65,
        w: Math.max(...x) - Math.min(...x) + 152,
        h: Math.max(...y) - Math.min(...y) + 132
      }
    ];
  })
);
const edges = computed(() => {
  const nodes = new Map(props.payload.nodes.map((n) => [n.id, n]));
  const pairs = new Map<string, typeof props.payload.edges>();
  for (const edge of props.payload.edges) {
    const key = JSON.stringify([edge.source, edge.target].sort());
    const list = pairs.get(key) ?? [];
    list.push(edge);
    pairs.set(key, list);
  }
  return [...pairs.values()].flatMap((pair) =>
    pair.flatMap((edge, index) => {
      const a = nodes.get(edge.source),
        b = nodes.get(edge.target);
      if (!a || !b) return [];
      const { x, y } = a.position,
        { x: u, y: v } = b.position;
      const dx = u - x,
        dy = v - y,
        len = Math.hypot(dx, dy) || 1;
      const bend =
        (index - (pair.length - 1) / 2) * 72 * (a.id < b.id ? 1 : -1);
      const cx = (x + u) / 2 - (dy / len) * bend,
        cy = (y + v) / 2 + (dx / len) * bend;
      const theta = Math.atan2(cy - v, cx - u);
      const endX = u + Math.cos(theta) * (radius(b) + 5),
        endY = v + Math.sin(theta) * (radius(b) + 5);
      const loop = 52 + index * 25;
      return [
        {
          edge,
          path:
            a === b
              ? `M${x},${y} c${loop},${-loop * 2} ${-loop},${-loop * 2} -12,-20`
              : `M${x},${y} Q${cx},${cy} ${endX},${endY}`,
          x: (x + 2 * cx + u) / 4,
          y: a === b ? y - loop * 1.5 : (y + 2 * cy + v) / 4
        }
      ];
    })
  );
});
</script>
<template>
  <defs
    ><marker
      :id="marker"
      markerWidth="7"
      markerHeight="7"
      refX="6"
      refY="3"
      orient="auto"
      ><path d="M0 0 6 3 0 6z" fill="context-stroke" /></marker
  ></defs>
  <g v-for="group in groups" :key="group.id" pointer-events="none">
    <rect
      :x="group.x"
      :y="group.y"
      :width="group.w"
      :height="group.h"
      rx="28"
      fill="var(--accent)"
      fill-opacity=".04"
      stroke="var(--theme-line)"
      stroke-dasharray="5 6"
    />
    <text
      :x="group.x + 20"
      :y="group.y + 21"
      text-anchor="start"
      fill="var(--text-secondary)"
      >{{ group.label }}</text
    >
  </g>
  <g
    v-for="{ edge, path, x, y } in edges"
    :key="edge.id"
    class="edge"
    :opacity="
      focus && edge.source !== focus && edge.target !== focus ? 0.16 : 1
    "
    @pointerdown.stop="store.selectedItem = edge"
  >
    <path :d="path" fill="none" stroke="transparent" stroke-width="16" />
    <path
      :d="path"
      fill="none"
      :stroke="color[edge.polarity]"
      :stroke-width="
        store.selectedItem === edge
          ? 4
          : store.flashingIds.has(edge.id)
            ? 3
            : 1 + edge.strength * 0.5
      "
      :marker-end="edge.directed ? 'url(#' + marker + ')' : undefined"
    />
    <text
      :x="x"
      :y="y - 6"
      :fill="color[edge.polarity]"
      font-size="12"
      paint-order="stroke"
      stroke="var(--surface-main)"
      stroke-width="5"
      stroke-linejoin="round"
      >{{ edge.label }}</text
    >
  </g>
  <g
    v-for="node in payload.nodes"
    :key="node.id"
    class="wg-node"
    :class="{ 'is-new': store.flashingIds.has(node.id) }"
    :data-point="node.id"
    :transform="`translate(${node.position.x} ${node.position.y})`"
    :opacity="focus && !neighbors.has(node.id) ? 0.22 : 1"
    @pointerenter="hover = node.id"
    @pointerleave="hover = ''"
  >
    <circle
      v-if="store.flashingIds.has(node.id)"
      class="wg-ring"
      :r="radius(node)"
      fill="none"
      stroke="var(--accent)"
      stroke-opacity="0"
    />
    <circle
      :r="radius(node)"
      :fill="
        store.selectedItem === node ? 'var(--accent)' : 'var(--surface-raised)'
      "
      :stroke="node.sourceMissing ? 'var(--text-secondary)' : 'var(--accent)'"
      :stroke-dasharray="node.sourceMissing ? '4 4' : undefined"
      :stroke-width="hover === node.id ? 4 : 2"
    />
    <text
      dy="5"
      :fill="
        store.selectedItem === node
          ? 'var(--surface-main)'
          : 'var(--text-primary)'
      "
      stroke="none"
      font-size="15"
      font-weight="600"
      >{{ Array.from(node.label).slice(0, 2).join("") }}</text
    >
    <text :y="radius(node) + 19" font-weight="600" fill="var(--text-primary)">{{
      node.label
    }}</text>
    <path
      v-if="node.position.pinned"
      d="M18 -29h10l-2 7 4 4H16l4-4zM23 -18v7"
      stroke="var(--accent)"
      fill="var(--surface-raised)"
      stroke-width="2"
    />
  </g>
</template>
