import type { WorkGraphDocument } from "@deepwrite/contracts";

/**
 * Projects a stored WorkGraphDocument into a concise semantic view that
 * matches the LLM tool write schema, stripping layout coordinates, polygons,
 * origin flags, sourceCursor document hashes, viewport and raw suppressed keys.
 */
export function projectGraphForRead(doc: WorkGraphDocument | null) {
  if (!doc) return null;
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
