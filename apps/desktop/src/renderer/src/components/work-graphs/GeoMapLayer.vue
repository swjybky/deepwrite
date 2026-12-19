<script setup lang="ts">
import { computed, useId } from "vue";
import type { GeoMapPayload } from "@deepwrite/contracts/renderer";
import { resolveBookImageUrl } from "../../composables/bookImageContext";
import { useWorkGraphStore } from "../../stores/workGraphStore";
import { t } from "./messages";
const props = defineProps<{ payload: GeoMapPayload }>();
const store = useWorkGraphStore();
const grid = useId(),
  arrow = useId();
const background = computed(() =>
  props.payload.backgroundImagePath && store.book
    ? resolveBookImageUrl(
        { book: store.book },
        props.payload.backgroundImagePath
      )
    : undefined
);
const shapes = {
  capital: "★",
  city: "●",
  sect: "▲",
  landmark: "◆",
  hazard: "!",
  interior: "INT.",
  exterior: "EXT.",
  set_hub: "▣",
  other: "•"
};
const dash = {
  road: "",
  sea: "10 5",
  secret: "3 7",
  border: "15 4 3 4",
  portal: "2 3",
  transition: "8 4"
};
const routes = computed(() => {
  const points = new Map(props.payload.locations.map((n) => [n.id, n]));
  return props.payload.routes.flatMap((route) => {
    const a = points.get(route.source),
      b = points.get(route.target);
    if (!a || !b) return [];
    const path = route.waypoints ?? [];
    const [x, y] = path.at(-1) ?? [a.x, a.y];
    const theta = Math.atan2(y - b.y, x - b.x);
    return [
      {
        route,
        points: [
          [a.x, a.y],
          ...path,
          [b.x + 26 * Math.cos(theta), b.y + 26 * Math.sin(theta)]
        ].join(" "),
        label: path[Math.floor(path.length / 2)] ?? [
          (a.x + b.x) / 2,
          (a.y + b.y) / 2
        ]
      }
    ];
  });
});
</script>
<template>
  <defs>
    <pattern :id="grid" patternUnits="userSpaceOnUse" width="50" height="50"
      ><path d="M50 0H0V50" stroke="var(--theme-line)" fill="none"
    /></pattern>
    <marker
      :id="arrow"
      markerWidth="8"
      markerHeight="8"
      refX="7"
      refY="4"
      orient="auto"
      ><path d="M0 0 7 4 0 8z" fill="context-stroke"
    /></marker>
  </defs>
  <rect
    v-bind="payload.canvasSize"
    :fill="
      payload.mapStyle === 'parchment'
        ? 'color-mix(in srgb,var(--warning) 12%,var(--surface-main))'
        : 'var(--surface-main)'
    "
    stroke="var(--theme-line)"
  />
  <image
    v-if="background"
    :href="background"
    v-bind="payload.canvasSize"
    opacity=".65"
  />
  <rect
    v-if="payload.mapStyle === 'grid'"
    v-bind="payload.canvasSize"
    :fill="'url(#' + grid + ')'"
  />
  <g
    v-for="region in payload.regions"
    :key="region.id"
    class="region"
    @pointerdown.stop="store.selectedItem = region"
  >
    <polygon
      :points="region.polygon.join(' ')"
      fill="var(--accent)"
      :fill-opacity="store.selectedItem === region ? 0.23 : 0.09"
      stroke="var(--accent)"
      stroke-opacity=".5"
      stroke-width="2"
    />
    <text
      v-bind="region.labelAnchor"
      fill="var(--text-secondary)"
      font-size="23"
      >{{ region.label }}</text
    >
  </g>
  <g
    v-for="{ route, points, label } in routes"
    :key="route.id"
    class="route"
    @pointerdown.stop="store.selectedItem = route"
  >
    <polyline
      :points="points"
      fill="none"
      stroke="transparent"
      stroke-width="17"
    />
    <polyline
      :points="points"
      fill="none"
      :stroke="
        route.routeType === 'secret' ? 'var(--warning)' : 'var(--accent)'
      "
      :stroke-width="
        store.selectedItem === route
          ? 5
          : store.flashingIds.has(route.id)
            ? 4
            : 2.5
      "
      :stroke-dasharray="dash[route.routeType]"
      :marker-end="'url(#' + arrow + ')'"
    />
    <text
      :x="label[0]"
      :y="label[1]"
      font-size="16"
      fill="var(--text-secondary)"
      >{{ route.label || t(route.routeType) }}</text
    >
  </g>
  <g
    v-for="loc in payload.locations"
    :key="loc.id"
    class="wg-node"
    :class="{ 'is-new': store.flashingIds.has(loc.id) }"
    :data-point="loc.id"
    :transform="`translate(${loc.x} ${loc.y})`"
  >
    <circle
      v-if="store.flashingIds.has(loc.id)"
      class="wg-ring"
      :r="19 + 2 * loc.importance"
      fill="none"
      stroke="var(--accent)"
      stroke-opacity="0"
    />
    <circle
      :r="19 + 2 * loc.importance"
      :stroke-dasharray="loc.sourceMissing ? '4 5' : undefined"
      :stroke="
        loc.sourceMissing
          ? 'var(--text-secondary)'
          : loc.category === 'hazard'
            ? 'var(--danger)'
            : 'var(--accent)'
      "
      stroke-width="3"
      :fill="
        store.selectedItem === loc
          ? 'var(--accent-soft)'
          : 'var(--surface-raised)'
      "
    />
    <text fill="var(--text-primary)" font-weight="600" dy="5">{{
      shapes[loc.category]
    }}</text>
    <text fill="var(--text-primary)" font-size="18" y="47">{{
      loc.label
    }}</text>
    <text v-if="loc.sceneCount" x="29" y="-20" fill="var(--accent)">{{
      t("sceneCount", { count: loc.sceneCount })
    }}</text>
    <path
      v-if="loc.pinned"
      d="M-26 -30h10l-2 7 4 4h-14l4-4zM-21 -19v7"
      stroke="var(--accent)"
      fill="var(--surface-raised)"
      stroke-width="2"
    />
  </g>
</template>
