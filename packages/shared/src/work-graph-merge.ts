import type {
  WorkGraphSourceCursor,
  WorkGraphSourceRef,
  WorkGraphDocument,
  WorkGraphPatch,
  NetworkGraphNode,
  GeoMapLocation,
  GeoMapRoute,
  NetworkGraphEdge,
  WorkGraphApplyPatchResult
} from "../../contracts/src/work-graphs";
import {
  layoutGeoMap,
  layoutNetworkGraph,
  type GeoMapZone
} from "./work-graph-layout";

const normalize = (value: string) =>
  value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => JSON.stringify(k) + ":" + canonical(v))
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
export function computeWorkGraphCursorHash(cursor: WorkGraphSourceCursor) {
  // The processing timestamp changes on retry even when all source files are unchanged.
  const { lastUpdatedAt: _, ...progress } = cursor;
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(canonical(progress)))
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return hash.toString(16).padStart(16, "0");
}
type Entity = NetworkGraphNode | GeoMapLocation;
type Link = NetworkGraphEdge | GeoMapRoute;
const UNIQUE_SOURCE_REF_KINDS = new Set<WorkGraphSourceRef["entityKind"]>([
  "catalog_character",
  "long_character",
  "long_worldbuilding_item"
]);
function hasUniqueSourceRef(
  ref?: WorkGraphSourceRef
): ref is WorkGraphSourceRef {
  return Boolean(ref && UNIQUE_SOURCE_REF_KINDS.has(ref.entityKind));
}
function refKey(ref: WorkGraphSourceRef) {
  return JSON.stringify([ref.workspace, ref.entityKind, ref.entityId]);
}
function entityKey(node: Entity) {
  return hasUniqueSourceRef(node.sourceRef)
    ? refKey(node.sourceRef)
    : normalize(node.label);
}
export function nodeSuppressionKey(node: NetworkGraphNode) {
  return "node:" + entityKey(node);
}
export function locationSuppressionKey(loc: GeoMapLocation) {
  return "location:" + entityKey(loc);
}
export function edgeSuppressionKey(edge: NetworkGraphEdge) {
  const ends = [edge.source, edge.target];
  if (!edge.directed) ends.sort();
  return (
    "edge:" +
    JSON.stringify([
      ...ends,
      edge.directed,
      normalize(edge.label),
      edge.stage ?? ""
    ])
  );
}
export function routeSuppressionKey(route: GeoMapRoute) {
  return (
    "route:" +
    JSON.stringify([
      route.source,
      route.target,
      route.routeType,
      normalize(route.label ?? "")
    ])
  );
}
type Change<T> = { id: string } & { [K in keyof T]?: T[K] | undefined };
function mergeRows<T extends { id: string }>(
  before: T[],
  add: T[] = [],
  update: Change<T>[] = [],
  remove: string[] = []
) {
  const rows = new Map(before.map((item) => [item.id, item]));
  for (const item of add) rows.set(item.id, { ...rows.get(item.id), ...item });
  for (const item of update) {
    const old = rows.get(item.id);
    if (old) rows.set(item.id, { ...old, ...item });
  }
  for (const id of remove) rows.delete(id);
  return [...rows.values()];
}
function names(node: Entity) {
  return [node.label, ...(node.aliases ?? [])].map(normalize);
}
function mergeEntities<T extends Entity>(
  before: T[],
  add: T[] = [],
  update: Change<T>[] = [],
  remove: string[] = [],
  suppressed: Set<string>,
  key: (node: T) => string
) {
  const removed = new Set(remove);
  const rows = new Map(
    before.filter((n) => !removed.has(n.id)).map((n) => [n.id, n])
  );
  const redirects = new Map<string, string>();
  const added = new Set<string>();
  function blocked(node: T) {
    const prefix = "position" in node ? "node:" : "location:";
    return (
      suppressed.has(key(node)) ||
      names(node).some((name) => suppressed.has(prefix + name))
    );
  }
  function modify(old: T, item: Change<T>) {
    const next = { ...old, ...item, id: old.id };
    if (blocked(old) || blocked(next)) return;
    if ("position" in old && old.position.pinned)
      Object.assign(next, { position: old.position });
    if ("pinned" in old && old.pinned)
      Object.assign(next, { x: old.x, y: old.y, pinned: true });
    if (old.origin === "user") next.origin = "user";
    if (item.aliases || old.label !== next.label) {
      const aliases = new Set([
        ...(old.aliases ?? []),
        ...(item.aliases ?? []),
        old.label
      ]);
      aliases.delete(next.label);
      if (aliases.size || old.aliases) next.aliases = [...aliases];
      else delete next.aliases;
    }
    if ("stages" in old || "stages" in item) {
      const oldStages = "stages" in old ? (old.stages ?? []) : [];
      const itemStages =
        "stages" in item && Array.isArray(item.stages) ? item.stages : [];
      const mergedStages = [...new Set([...oldStages, ...itemStages])];
      if (mergedStages.length) {
        Object.assign(next, { stages: mergedStages });
      }
    }
    rows.set(old.id, next);
  }
  for (const item of add) {
    if (removed.has(item.id) || blocked(item)) continue;
    const candidates = [...rows.values()];
    const labels = new Set(names(item));
    const old =
      rows.get(item.id) ??
      (hasUniqueSourceRef(item.sourceRef)
        ? candidates.find(
            (n) =>
              hasUniqueSourceRef(n.sourceRef) &&
              refKey(n.sourceRef) === refKey(item.sourceRef!)
          )
        : undefined) ??
      candidates.find(
        (n) =>
          names(n).some((label) => labels.has(label)) &&
          !(
            hasUniqueSourceRef(item.sourceRef) &&
            hasUniqueSourceRef(n.sourceRef)
          )
      );
    if (old) {
      redirects.set(item.id, old.id);
      // Regenerated IDs often carry placeholder coordinates and a spelling variant.
      const sameId = old.id === item.id;
      const changes = {
        ...item,
        label: sameId ? item.label : old.label,
        aliases: [...(item.aliases ?? []), item.label]
      };
      if ("position" in old) Object.assign(changes, { position: old.position });
      else Object.assign(changes, { x: old.x, y: old.y, pinned: old.pinned });
      modify(old, changes);
    } else {
      rows.set(item.id, item);
      added.add(item.id);
    }
  }
  for (const item of update) {
    const old = rows.get(redirects.get(item.id) ?? item.id);
    if (old) modify(old, item);
  }
  return { rows: [...rows.values()], added, redirects };
}
function mergeLinks<T extends Link>(
  before: T[],
  add: T[] = [],
  update: Change<T>[] = [],
  remove: string[] = [],
  entities: ReturnType<typeof mergeEntities>,
  suppressed: Set<string>,
  key: (link: T) => string
) {
  const ids = new Set(entities.rows.map((n) => n.id));
  const rows = new Map(before.map((e) => [e.id, e]));
  const redirect = (id: string) => entities.redirects.get(id) ?? id;
  const linkIds = new Map<string, string>();
  function merge(item: T, old?: T) {
    const next = {
      ...item,
      source: redirect(item.source),
      target: redirect(item.target)
    };
    if ((old && suppressed.has(key(old))) || suppressed.has(key(next))) return;
    if (!ids.has(next.source) || !ids.has(next.target)) return;
    const match = old ?? [...rows.values()].find((e) => key(e) === key(next));
    if (match) {
      linkIds.set(item.id, match.id);
      rows.set(match.id, {
        ...match,
        ...next,
        id: match.id,
        origin: match.origin
      });
    } else rows.set(next.id, next);
  }
  for (const link of add) merge(link, rows.get(link.id));
  for (const change of update) {
    const old = rows.get(linkIds.get(change.id) ?? change.id);
    if (old) merge({ ...old, ...change, id: old.id }, old);
  }
  for (const id of remove) rows.delete(id);
  return [...rows.values()].filter(
    (e) => ids.has(e.source) && ids.has(e.target)
  );
}
function diff(before: { id: string }[], after: { id: string }[]) {
  const old = new Map(before.map((n) => [n.id, n]));
  let added = 0,
    updated = 0;
  for (const row of after) {
    const previous = old.get(row.id);
    if (!previous) added++;
    else if (previous !== row && canonical(row) !== canonical(previous))
      updated++;
  }
  return { added, updated, removed: before.length + added - after.length };
}
export function applyWorkGraphPatch(
  doc: WorkGraphDocument,
  patch: WorkGraphPatch,
  options: {
    locale?: "zh-CN" | "en-US";
    locationZones?: ReadonlyMap<string, GeoMapZone>;
  } = {}
): WorkGraphApplyPatchResult {
  const p = doc.payload,
    suppressed = new Set(doc.suppressedKeys);
  const document = {
    ...doc,
    sourceCursor: patch.sourceCursor ?? doc.sourceCursor,
    ...(patch.generationPolicy !== undefined
      ? {
          generationPolicy: {
            ...doc.generationPolicy,
            ...patch.generationPolicy
          }
        }
      : {})
  };
  let nodes, edges;
  if (p.renderer === "network") {
    if (
      patch.addRegions?.length ||
      patch.updateRegions?.length ||
      patch.removeRegionIds?.length ||
      patch.addLocations?.length ||
      patch.updateLocations?.length ||
      patch.removeLocationIds?.length ||
      patch.addRoutes?.length ||
      patch.updateRoutes?.length ||
      patch.removeRouteIds?.length
    )
      throw new Error("Map patch on a network graph");
    const merged = mergeEntities(
      p.nodes,
      patch.addNodes,
      patch.updateNodes,
      patch.removeNodeIds,
      suppressed,
      nodeSuppressionKey
    );
    const links = mergeLinks(
      p.edges,
      patch.addEdges,
      patch.updateEdges,
      patch.removeEdgeIds,
      merged,
      suppressed,
      edgeSuppressionKey
    );
    const layoutMode = patch.layoutMode ?? p.layoutMode;
    const payload = {
      ...p,
      layoutMode,
      nodes: merged.rows,
      edges: links,
      groups: mergeRows(p.groups, patch.addGroups, patch.updateGroups)
    };
    document.payload =
      layoutMode !== p.layoutMode
        ? layoutNetworkGraph(payload)
        : merged.added.size
          ? layoutNetworkGraph(payload, { onlyIds: merged.added })
          : payload;
    nodes = diff(p.nodes, document.payload.nodes);
    edges = diff(p.edges, links);
  } else {
    if (
      patch.addNodes?.length ||
      patch.updateNodes?.length ||
      patch.removeNodeIds?.length ||
      patch.addEdges?.length ||
      patch.updateEdges?.length ||
      patch.removeEdgeIds?.length
    )
      throw new Error("Network patch on a map");
    const merged = mergeEntities(
      p.locations,
      patch.addLocations,
      patch.updateLocations,
      patch.removeLocationIds,
      suppressed,
      locationSuppressionKey
    );
    const routes = mergeLinks(
      p.routes,
      patch.addRoutes,
      patch.updateRoutes,
      patch.removeRouteIds,
      merged,
      suppressed,
      routeSuppressionKey
    );
    const regions = mergeRows(
      p.regions,
      patch.addRegions,
      patch.updateRegions,
      patch.removeRegionIds
    );
    const locations = merged.rows.map((n) => {
      if (n.regionId && patch.removeRegionIds?.includes(n.regionId)) {
        const { regionId: _, ...rest } = n;
        return rest;
      }
      return n;
    });
    const payload = {
      ...p,
      mapStyle: patch.mapStyle ?? p.mapStyle,
      regions,
      locations,
      routes
    };
    const needsRegionLayout = regions.some((r) => r.polygon.length < 3);
    document.payload =
      merged.added.size || needsRegionLayout
        ? layoutGeoMap(payload, {
            onlyIds: merged.added,
            ...(options.locationZones
              ? { locationZones: options.locationZones }
              : {})
          })
        : payload;
    nodes = diff(p.locations, document.payload.locations);
    edges = diff(p.routes, routes);
  }
  const diffStats = {
    addedNodes: nodes.added,
    updatedNodes: nodes.updated,
    removedNodes: nodes.removed,
    addedEdges: edges.added,
    updatedEdges: edges.updated,
    removedEdges: edges.removed
  };
  const zh = options.locale === "zh-CN";
  const labels =
    p.renderer === "network"
      ? zh
        ? ["节点", "关系"]
        : ["Nodes", "Edges"]
      : zh
        ? ["地点", "路线"]
        : ["Locations", "Routes"];
  const summaryLines = [
    patch.summary,
    ...[nodes, edges].map(
      (d, i) => labels[i] + " +" + d.added + " ~" + d.updated + " -" + d.removed
    )
  ].filter(Boolean);
  return { document, diffStats, summaryLines };
}
