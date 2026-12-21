import type {
  NetworkGraphPayload,
  GeoMapPayload,
  WorkGraphDocument,
  GeoMapRegion
} from "../../contracts/src/work-graphs";

type Point = { x: number; y: number };
export const GEO_MAP_ZONES = [
  "center",
  "north",
  "south",
  "east",
  "west",
  "northeast",
  "northwest",
  "southeast",
  "southwest"
] as const;
export type GeoMapZone = (typeof GEO_MAP_ZONES)[number];
const ZONE_GRID: Record<GeoMapZone, readonly [number, number]> = {
  northwest: [0, 0],
  north: [1, 0],
  northeast: [2, 0],
  west: [0, 1],
  center: [1, 1],
  east: [2, 1],
  southwest: [0, 2],
  south: [1, 2],
  southeast: [2, 2]
};
const FALLBACK_ZONE_ORDER: readonly GeoMapZone[] = [
  "center",
  "north",
  "south",
  "west",
  "east",
  "northwest",
  "northeast",
  "southwest",
  "southeast"
];
interface LayoutOptions {
  unlockAll?: boolean;
  onlyIds?: ReadonlySet<string>;
  focusNodeId?: string;
  regionZones?: ReadonlyMap<string, GeoMapZone>;
  locationZones?: ReadonlyMap<string, GeoMapZone>;
}
function movable(id: string, pinned: boolean, options: LayoutOptions) {
  return (
    (!pinned || options.unlockAll) &&
    (!options.onlyIds || options.onlyIds.has(id))
  );
}
function circle(center: Point, radius: number, angle: number) {
  return {
    x: center.x + radius * Math.cos(angle),
    y: center.y + radius * Math.sin(angle)
  };
}
function available(occupied: Point[], p: Point, scale = 1) {
  return occupied.every(
    (q) =>
      Math.abs(q.x - p.x) >= 185 * scale || Math.abs(q.y - p.y) >= 125 * scale
  );
}
function spread(occupied: Point[], target: Point) {
  for (let ring = 0; ; ring++) {
    for (let i = 0; i < Math.max(1, ring * 8); i++) {
      const p = circle(
        target,
        ring * 140,
        ring ? (2 * Math.PI * i) / (ring * 8) : 0
      );
      if (available(occupied, p)) return p;
    }
  }
}
function levels(payload: NetworkGraphPayload, focus: string) {
  const neighbors = new Map(payload.nodes.map((n) => [n.id, [] as string[]]));
  const incoming = new Set<string>();
  for (const e of payload.edges) {
    neighbors.get(e.source)?.push(e.target);
    incoming.add(e.target);
    if (payload.layoutMode === "radial_ego" || !e.directed)
      neighbors.get(e.target)?.push(e.source);
  }
  const queue =
    payload.layoutMode === "radial_ego"
      ? [focus]
      : payload.nodes.filter((n) => !incoming.has(n.id)).map((n) => n.id);
  if (!queue.length) queue.push(focus);
  const depth = new Map(queue.map((id) => [id, 0]));
  for (const id of queue) {
    for (const next of neighbors.get(id) ?? []) {
      if (!depth.has(next)) {
        depth.set(next, depth.get(id)! + 1);
        queue.push(next);
      }
    }
  }
  return depth;
}

export function layoutNetworkGraph(
  payload: NetworkGraphPayload,
  options: LayoutOptions = {}
): NetworkGraphPayload {
  if (!payload.nodes.length) return payload;
  const center = { x: 600, y: 380 };
  const nodes = [...payload.nodes].sort((a, b) => b.importance - a.importance);
  const focus = nodes.find((n) => n.id === options.focusNodeId) ?? nodes[0]!;
  const depth = levels(payload, focus.id);
  const cluster = payload.layoutMode === "force_cluster";
  const groups = new Map(
    [...payload.groups]
      .sort((a, b) => a.order - b.order)
      .map((g, i) => [g.id, i])
  );
  const buckets = new Map<number, typeof nodes>();
  const outer =
    1 + Array.from(depth.values()).reduce((a, b) => Math.max(a, b), 0);
  for (const n of nodes) {
    const key = cluster
      ? (groups.get(n.groupId ?? "") ?? groups.size)
      : (depth.get(n.id) ?? outer);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(n);
  }
  const fixed = nodes.filter((n) => !movable(n.id, n.position.pinned, options));
  const occupied: Point[] = fixed.map((n) => n.position);
  const targets = new Map<string, Point>();
  const origin = fixed.includes(focus) ? focus.position : center;
  let sector = 0;
  for (const [level, members] of buckets) {
    const anchor = circle(
      center,
      buckets.size === 1 ? 0 : 270,
      (sector++ * Math.PI * 2) / buckets.size
    );
    members.forEach((n, i) => {
      if (!movable(n.id, n.position.pinned, options)) {
        targets.set(n.id, n.position);
        return;
      }
      const target = cluster
        ? circle(anchor, 165 * Math.sqrt(i), i * 2.399963)
        : payload.layoutMode === "radial_ego"
          ? circle(
              origin,
              Math.max(220 * level, (members.length - 1) * 32),
              (2 * Math.PI * i) / members.length
            )
          : {
              x: center.x + (i - (members.length - 1) / 2) * 210,
              y: 100 + level * 145
            };
      targets.set(n.id, target);
    });
  }
  // Relax connections from deterministic cluster seeds before reserving label space.
  if (cluster) {
    const pinned = new Set(occupied);
    for (let step = 0; step < 12; step++) {
      for (const edge of payload.edges) {
        const a = targets.get(edge.source),
          b = targets.get(edge.target);
        if (!a || !b) continue;
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        if (distance <= 190) continue;
        const dx = (b.x - a.x) * 0.025 * edge.strength,
          dy = (b.y - a.y) * 0.025 * edge.strength;
        if (!pinned.has(a)) {
          a.x += dx;
          a.y += dy;
        }
        if (!pinned.has(b)) {
          b.x -= dx;
          b.y -= dy;
        }
      }
    }
  }
  const positions = new Map<string, Point>();
  for (const node of nodes) {
    if (!movable(node.id, node.position.pinned, options)) continue;
    const point = spread(occupied, targets.get(node.id)!);
    occupied.push(point);
    positions.set(node.id, point);
  }
  return {
    ...payload,
    nodes: payload.nodes.map((n) => {
      const point = positions.get(n.id);
      return point ? { ...n, position: { ...point, pinned: false } } : n;
    })
  };
}

function makeRegionGeometry(
  x0: number,
  y0: number,
  x1: number,
  y1: number
): { polygon: [number, number][]; labelAnchor: Point } {
  const w = Math.max(80, x1 - x0);
  const h = Math.max(80, y1 - y0);
  const cutX = Math.min(28, w * 0.12);
  const cutY = Math.min(28, h * 0.12);
  const polygon: [number, number][] = [
    [Math.round(x0 + cutX), Math.round(y0)],
    [Math.round(x1 - cutX), Math.round(y0)],
    [Math.round(x1), Math.round(y0 + cutY)],
    [Math.round(x1), Math.round(y1 - cutY)],
    [Math.round(x1 - cutX), Math.round(y1)],
    [Math.round(x0 + cutX), Math.round(y1)],
    [Math.round(x0), Math.round(y1 - cutY)],
    [Math.round(x0), Math.round(y0 + cutY)]
  ];
  return {
    polygon,
    labelAnchor: {
      x: Math.round((x0 + x1) / 2),
      y: Math.round(y0 + Math.min(38, h * 0.22))
    }
  };
}

function zoneCellBox(
  zone: GeoMapZone,
  canvasSize: { width: number; height: number },
  slotIndex = 0,
  slotCount = 1
) {
  const margin = 48;
  const gap = 24;
  const [col, row] = ZONE_GRID[zone];
  const cellW = (canvasSize.width - margin * 2 - gap * 2) / 3;
  const cellH = (canvasSize.height - margin * 2 - gap * 2) / 3;
  const baseX = margin + col * (cellW + gap);
  const baseY = margin + row * (cellH + gap);
  if (slotCount <= 1) {
    return { x0: baseX, y0: baseY, x1: baseX + cellW, y1: baseY + cellH };
  }
  const subCols = Math.ceil(Math.sqrt(slotCount));
  const subRows = Math.ceil(slotCount / subCols);
  const subGap = 14;
  const subW = (cellW - subGap * (subCols - 1)) / subCols;
  const subH = (cellH - subGap * (subRows - 1)) / subRows;
  const sc = slotIndex % subCols;
  const sr = Math.floor(slotIndex / subCols);
  const x0 = baseX + sc * (subW + subGap);
  const y0 = baseY + sr * (subH + subGap);
  return { x0, y0, x1: x0 + subW, y1: y0 + subH };
}

export function geoZoneCenter(
  zone: GeoMapZone,
  canvasSize: { width: number; height: number }
): Point {
  const box = zoneCellBox(zone, canvasSize);
  return {
    x: Math.round((box.x0 + box.x1) / 2),
    y: Math.round((box.y0 + box.y1) / 2)
  };
}

/**
 * Generates clean non-overlapping polygons and label anchors for regions
 * that do not yet have valid geometry (`polygon.length < 3`).
 * Existing regions with valid polygons are preserved untouched.
 */
export function layoutGeoMapRegions(
  regions: readonly GeoMapRegion[],
  canvasSize: { width: number; height: number },
  regionZones?: ReadonlyMap<string, GeoMapZone>
): GeoMapRegion[] {
  const missing = regions.filter((r) => r.polygon.length < 3);
  if (!missing.length) return [...regions];
  const existing = regions.filter((r) => r.polygon.length >= 3);
  const hasAnyZone = missing.some((r) => regionZones?.has(r.id));
  const generated = new Map<
    string,
    { polygon: [number, number][]; labelAnchor: Point }
  >();

  if (!existing.length && !hasAnyZone) {
    const margin = 48;
    const gap = 28;
    const cols = Math.max(
      1,
      Math.ceil(
        Math.sqrt((missing.length * canvasSize.width) / canvasSize.height)
      )
    );
    const rows = Math.ceil(missing.length / cols);
    const cellW = (canvasSize.width - margin * 2 - gap * (cols - 1)) / cols;
    const cellH = (canvasSize.height - margin * 2 - gap * (rows - 1)) / rows;
    missing.forEach((region, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      const x0 = margin + col * (cellW + gap);
      const y0 = margin + row * (cellH + gap);
      generated.set(
        region.id,
        makeRegionGeometry(x0, y0, x0 + cellW, y0 + cellH)
      );
    });
  } else {
    const occupiedZones = new Set<GeoMapZone>();
    for (const zone of FALLBACK_ZONE_ORDER) {
      const center = geoZoneCenter(zone, canvasSize);
      if (existing.some((r) => inside(center, r))) occupiedZones.add(zone);
    }
    const buckets = new Map<GeoMapZone, GeoMapRegion[]>();
    const pushBucket = (zone: GeoMapZone, region: GeoMapRegion) => {
      const list = buckets.get(zone) ?? [];
      list.push(region);
      buckets.set(zone, list);
      occupiedZones.add(zone);
    };
    const unzoned: GeoMapRegion[] = [];
    for (const region of missing) {
      const zone = regionZones?.get(region.id);
      if (zone) pushBucket(zone, region);
      else unzoned.push(region);
    }
    let fallbackCursor = 0;
    for (const region of unzoned) {
      const free = FALLBACK_ZONE_ORDER.find((z) => !occupiedZones.has(z));
      const zone =
        free ??
        FALLBACK_ZONE_ORDER[fallbackCursor++ % FALLBACK_ZONE_ORDER.length]!;
      pushBucket(zone, region);
    }
    for (const [zone, list] of buckets) {
      list.forEach((region, idx) => {
        const box = zoneCellBox(zone, canvasSize, idx, list.length);
        generated.set(
          region.id,
          makeRegionGeometry(box.x0, box.y0, box.x1, box.y1)
        );
      });
    }
  }

  return regions.map((region) => {
    const geom = generated.get(region.id);
    return geom ? { ...region, ...geom } : region;
  });
}

function inside(p: Point, region: GeoMapRegion) {
  const polygon = region.polygon;
  if (polygon.length < 3) return true;
  let result = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [x, y] = polygon[i]!,
      [u, v] = polygon[j]!;
    if (y > p.y !== v > p.y && p.x < ((u - x) * (p.y - y)) / (v - y) + x)
      result = !result;
  }
  return result;
}
function insideWithPadding(p: Point, region: GeoMapRegion, pad: number) {
  if (!inside(p, region)) return false;
  if (pad <= 0 || region.polygon.length < 3) return true;
  if (
    Math.abs(p.x - region.labelAnchor.x) < 110 &&
    Math.abs(p.y - region.labelAnchor.y) < 42
  ) {
    return false;
  }
  return (
    inside({ x: p.x + pad, y: p.y }, region) &&
    inside({ x: p.x - pad, y: p.y }, region) &&
    inside({ x: p.x, y: p.y + pad }, region) &&
    inside({ x: p.x, y: p.y - pad }, region)
  );
}
export function layoutGeoMap(
  payload: GeoMapPayload,
  options: LayoutOptions = {}
): GeoMapPayload {
  const { width, height } = payload.canvasSize;
  const laidOutRegions = layoutGeoMapRegions(
    payload.regions,
    payload.canvasSize,
    options.regionZones
  );
  const occupied: Point[] = payload.locations.filter(
    (n) => !movable(n.id, n.pinned, options)
  );
  const regions = new Map(laidOutRegions.map((r) => [r.id, r]));
  const columns = Math.max(
    1,
    Math.ceil(Math.sqrt((payload.locations.length * width) / height))
  );
  const rows = Math.ceil(payload.locations.length / columns);
  function place(i: number, region?: GeoMapRegion, zone?: GeoMapZone) {
    const center = region
      ? region.polygon.length
        ? region.polygon.reduce(
            (p, [x, y]) => ({
              x: p.x + x / region.polygon.length,
              y: p.y + y / region.polygon.length
            }),
            { x: 0, y: 0 }
          )
        : region.labelAnchor
      : zone
        ? geoZoneCenter(zone, payload.canvasSize)
        : {
            x: (width * ((i % columns) + 0.5)) / columns,
            y: (height * (Math.floor(i / columns) + 0.5)) / rows
          };
    for (const [scale, pad] of [
      [1, 46],
      [0.65, 36],
      [0.35, 18],
      [0.15, 0]
    ] as const) {
      for (let j = 0; j < 256; j++) {
        const p = circle(center, scale * 65 * Math.sqrt(j), j * 2.399963);
        if (
          p.x > 0 &&
          p.x < width &&
          p.y > 0 &&
          p.y < height &&
          (!region || insideWithPadding(p, region, pad)) &&
          available(occupied, p, scale)
        )
          return p;
      }
    }
    return {
      x: Math.max(0, Math.min(center.x, width)),
      y: Math.max(0, Math.min(center.y, height))
    };
  }
  return {
    ...payload,
    regions: laidOutRegions,
    locations: payload.locations.map((n, i) => {
      if (!movable(n.id, n.pinned, options)) return n;
      const p = place(
        i,
        regions.get(n.regionId ?? ""),
        options.locationZones?.get(n.id)
      );
      occupied.push(p);
      return { ...n, ...p, pinned: false };
    })
  };
}
export function exportWorkGraphToMarkdown(
  doc: WorkGraphDocument,
  locale: "zh-CN" | "en-US"
) {
  const zh = locale === "zh-CN",
    p = doc.payload;
  const lines = ["# " + doc.title];
  if (doc.description) lines.push("", doc.description);
  const network = p.renderer === "network";
  const nodes = network ? p.nodes : p.locations;
  const labels = new Map(nodes.map((n) => [n.id, n.label]));
  const groups = network ? p.groups : p.regions;
  const groupLabels = new Map(groups.map((g) => [g.id, g.label]));
  if (groups.length)
    lines.push(
      "",
      network ? (zh ? "## 分组" : "## Groups") : zh ? "## 区域" : "## Regions",
      ...groups.map((g) => "- " + g.label)
    );
  lines.push(
    "",
    network ? (zh ? "## 节点" : "## Nodes") : zh ? "## 地点" : "## Locations"
  );
  const tierLabels = zh
    ? {
        protagonist: "主角",
        major_supporting: "主要配角",
        minor_supporting: "次要配角",
        passerby: "路人"
      }
    : {
        protagonist: "Protagonist",
        major_supporting: "Major Supporting",
        minor_supporting: "Minor Supporting",
        passerby: "Passerby"
      };
  for (const n of nodes) {
    const group = groupLabels.get(
      ("position" in n ? n.groupId : n.regionId) ?? ""
    );
    const tier =
      "position" in n && n.roleTier ? tierLabels[n.roleTier] : undefined;
    const stages =
      "position" in n && n.stages?.length ? n.stages.join(" / ") : undefined;
    lines.push(
      "- " +
        [n.label, tier, group, stages, n.summary].filter(Boolean).join(" · ")
    );
  }
  lines.push(
    "",
    network
      ? zh
        ? "## 关系"
        : "## Relationships"
      : zh
        ? "## 路线"
        : "## Routes"
  );
  for (const e of network ? p.edges : p.routes) {
    const arrow = "directed" in e && !e.directed ? " ↔ " : " → ";
    const detail =
      "description" in e
        ? e.description
        : "travelConstraint" in e
          ? e.travelConstraint
          : undefined;
    lines.push(
      "- " +
        [labels.get(e.source) + arrow + labels.get(e.target), e.label, detail]
          .filter(Boolean)
          .join(" · ")
    );
  }
  return lines.join("\n") + "\n";
}
