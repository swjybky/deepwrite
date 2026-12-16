import type {
  NetworkGraphPayload,
  GeoMapPayload,
  WorkGraphDocument,
  GeoMapRegion
} from "../../contracts/src/work-graphs";

type Point = { x: number; y: number };
interface LayoutOptions {
  unlockAll?: boolean;
  onlyIds?: ReadonlySet<string>;
  focusNodeId?: string;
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
    for (let step = 0; step < 12; step++) {
      for (const edge of payload.edges) {
        const a = targets.get(edge.source),
          b = targets.get(edge.target);
        if (!a || !b) continue;
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        if (distance <= 190) continue;
        const dx = (b.x - a.x) * 0.025 * edge.strength,
          dy = (b.y - a.y) * 0.025 * edge.strength;
        if (!occupied.includes(a)) {
          a.x += dx;
          a.y += dy;
        }
        if (!occupied.includes(b)) {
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
export function layoutGeoMap(
  payload: GeoMapPayload,
  options: LayoutOptions = {}
): GeoMapPayload {
  const { width, height } = payload.canvasSize;
  const occupied: Point[] = payload.locations.filter(
    (n) => !movable(n.id, n.pinned, options)
  );
  const regions = new Map(payload.regions.map((r) => [r.id, r]));
  const columns = Math.max(
    1,
    Math.ceil(Math.sqrt((payload.locations.length * width) / height))
  );
  const rows = Math.ceil(payload.locations.length / columns);
  function place(i: number, region?: GeoMapRegion) {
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
      : {
          x: (width * ((i % columns) + 0.5)) / columns,
          y: (height * (Math.floor(i / columns) + 0.5)) / rows
        };
    for (const scale of [1, 0.65, 0.35, 0.15]) {
      for (let j = 0; j < 256; j++) {
        const p = circle(center, scale * 65 * Math.sqrt(j), j * 2.399963);
        if (
          p.x > 0 &&
          p.x < width &&
          p.y > 0 &&
          p.y < height &&
          (!region || inside(p, region)) &&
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
    locations: payload.locations.map((n, i) => {
      if (!movable(n.id, n.pinned, options)) return n;
      const p = place(i, regions.get(n.regionId ?? ""));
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
  for (const n of nodes) {
    const group = groupLabels.get(
      ("position" in n ? n.groupId : n.regionId) ?? ""
    );
    lines.push("- " + [n.label, group, n.summary].filter(Boolean).join(" · "));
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
