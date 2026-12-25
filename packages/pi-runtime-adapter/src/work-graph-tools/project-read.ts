import type { WorkGraphDocument, WorkGraphKind } from "@deepwrite/contracts";

export interface MissingWorkGraphReadResult {
  exists: false;
  kind?: WorkGraphKind;
  recommended_tool: "graph_propose_network" | "graph_propose_map";
  hint: string;
}

export function projectMissingGraphForRead({
  kind,
  en = false
}: {
  kind?: WorkGraphKind | undefined;
  en?: boolean | undefined;
}): MissingWorkGraphReadResult {
  const isMap = kind === "world_map";
  const recommended_tool = isMap
    ? "graph_propose_map"
    : "graph_propose_network";
  const hint = en
    ? isMap
      ? "No world_map exists yet. Call graph_propose_map directly without graph_id (with optional title) to automatically create the map container and write content; do not ask the user to create it in the UI first."
      : `No ${kind ?? "matching"} graph exists yet. Call graph_propose_network directly without graph_id (pass kind${kind ? `="${kind}"` : ""} and optional title) to automatically create the graph container and write content; do not ask the user to create it in the UI first.`
    : isMap
      ? "当前尚无地理图。无需让用户在界面先建容器，直接调用 graph_propose_map 并省略 graph_id（可传 title），系统会自动创建图谱容器并写入内容。"
      : `当前尚无${kind ? ` ${kind} 类型` : "该类型"}图谱。无需让用户在界面先建容器，直接调用 graph_propose_network，省略 graph_id 并传入 kind${kind ? `="${kind}"` : ""} 与可选 title，系统会自动创建图谱容器并写入内容。`;
  return {
    exists: false,
    ...(kind ? { kind } : {}),
    recommended_tool,
    hint
  };
}

/**
 * Projects a stored WorkGraphDocument into a concise semantic view that
 * matches the LLM tool write schema, stripping layout coordinates, polygons,
 * origin flags, sourceCursor document hashes, viewport and raw suppressed keys.
 */
export function projectGraphForRead(
  doc: WorkGraphDocument | null,
  options?: { kind?: WorkGraphKind | undefined; en?: boolean | undefined }
) {
  if (!doc) {
    return projectMissingGraphForRead({
      kind: options?.kind,
      en: options?.en
    });
  }
  const base = {
    id: doc.id,
    kind: doc.kind,
    title: doc.title,
    ...(doc.description ? { description: doc.description } : {})
  };
  const payload = doc.payload;
  if (payload.renderer === "network") {
    const groupLabels = new Map(payload.groups.map((g) => [g.id, g.label]));
    return {
      ...base,
      layout_mode: payload.layoutMode,
      ...(doc.generationPolicy?.excludePasserby
        ? { passerby_policy: "exclude" as const }
        : {}),
      ...(payload.groups.length
        ? { groups: payload.groups.map((g) => ({ id: g.id, label: g.label })) }
        : {}),
      nodes: payload.nodes.map((n) => ({
        id: n.id,
        label: n.label,
        ...(n.aliases?.length ? { aliases: n.aliases } : {}),
        ...(n.subtitle ? { subtitle: n.subtitle } : {}),
        ...(n.groupId
          ? { group: groupLabels.get(n.groupId) ?? n.groupId }
          : {}),
        ...(n.roleTier ? { role_tier: n.roleTier } : {}),
        ...(n.stages?.length ? { stages: n.stages } : {}),
        importance: n.importance,
        ...(n.tags?.length ? { tags: n.tags } : {}),
        ...(n.summary ? { summary: n.summary } : {}),
        ...(n.sourceRef ? { source_id: n.sourceRef.entityId } : {}),
        ...(n.sourceMissing ? { source_status: "missing" as const } : {})
      })),
      edges: payload.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        label: e.label,
        direction: e.directed ? ("directed" as const) : ("undirected" as const),
        polarity: e.polarity,
        strength: e.strength,
        ...(e.relationType ? { relation_type: e.relationType } : {}),
        ...(e.stage ? { stage: e.stage } : {}),
        ...(e.description ? { description: e.description } : {}),
        ...(e.evidence ? { evidence: e.evidence } : {})
      }))
    };
  }

  const regionLabels = new Map(payload.regions.map((r) => [r.id, r.label]));
  return {
    ...base,
    map_style: payload.mapStyle,
    ...(payload.regions.length
      ? {
          regions: payload.regions.map((r) => ({
            id: r.id,
            label: r.label,
            ...(r.factionNodeId ? { faction_node_id: r.factionNodeId } : {}),
            ...(r.summary ? { summary: r.summary } : {}),
            ...(r.sourceRef ? { source_id: r.sourceRef.entityId } : {})
          }))
        }
      : {}),
    locations: payload.locations.map((l) => ({
      id: l.id,
      label: l.label,
      category: l.category,
      ...(l.regionId
        ? { region: regionLabels.get(l.regionId) ?? l.regionId }
        : {}),
      importance: l.importance,
      ...(l.aliases?.length ? { aliases: l.aliases } : {}),
      ...(l.summary ? { summary: l.summary } : {}),
      ...(l.sceneCount !== undefined ? { scene_count: l.sceneCount } : {}),
      ...(l.episodes?.length ? { episodes: l.episodes } : {}),
      ...(l.sourceRef ? { source_id: l.sourceRef.entityId } : {}),
      ...(l.sourceMissing ? { source_status: "missing" as const } : {})
    })),
    routes: payload.routes.map((r) => ({
      id: r.id,
      source: r.source,
      target: r.target,
      ...(r.label ? { label: r.label } : {}),
      route_type: r.routeType,
      ...(r.travelConstraint ? { travel_constraint: r.travelConstraint } : {})
    }))
  };
}
