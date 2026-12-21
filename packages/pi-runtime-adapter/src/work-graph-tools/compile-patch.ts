import {
  WorkGraphPatchSchema,
  type GeoMapLocation,
  type GeoMapPayload,
  type GeoMapRegion,
  type GeoMapRoute,
  type NetworkGraphEdge,
  type NetworkGraphGroup,
  type NetworkGraphNode,
  type NetworkGraphPayload,
  type WorkGraphBookRef,
  type WorkGraphDocument,
  type WorkGraphKind,
  type WorkGraphPatch,
  type WorkGraphSourceRef
} from "@deepwrite/contracts";
import {
  geoZoneCenter,
  layoutGeoMapRegions,
  type GeoMapZone
} from "@deepwrite/shared";
import type {
  ColorToken,
  ProposeMapParams,
  ProposeNetworkParams,
  SourceKindInput
} from "./schemas";

const COLOR_CYCLE: readonly ColorToken[] = [
  "accent",
  "teal",
  "purple",
  "warning",
  "success",
  "danger",
  "neutral"
];

const UNIQUE_SOURCE_REF_KINDS = new Set<WorkGraphSourceRef["entityKind"]>([
  "catalog_character",
  "long_character",
  "long_worldbuilding_item"
]);

function normalize(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

function clampRank(value: number | undefined): 1 | 2 | 3 {
  if (value === 1 || value === 2 || value === 3) return value;
  return 2;
}

function hash8(text: string): string {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function makeIdAllocator(used: Set<string>) {
  return (prefix: string, seed: string, preferred?: string): string => {
    const cleanPreferred = preferred?.trim();
    if (cleanPreferred && !used.has(cleanPreferred)) {
      used.add(cleanPreferred);
      return cleanPreferred;
    }
    const ascii = seed
      .normalize("NFKC")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, "_")
      .replace(/^_+|_+$/gu, "")
      .slice(0, 32);
    const base = `${prefix}_${ascii || hash8(normalize(seed) || prefix)}`;
    let candidate = base;
    let index = 2;
    while (used.has(candidate)) {
      candidate = `${base}_${index++}`;
    }
    used.add(candidate);
    return candidate;
  };
}

function hasUniqueSourceRef(
  ref?: WorkGraphSourceRef
): ref is WorkGraphSourceRef {
  return Boolean(ref && UNIQUE_SOURCE_REF_KINDS.has(ref.entityKind));
}

function refKey(ref: WorkGraphSourceRef): string {
  return JSON.stringify([ref.workspace, ref.entityKind, ref.entityId]);
}

const SHARED_DOCUMENT_SOURCE_IDS = new Set([
  "character_design",
  "character_overview",
  "worldbuilding",
  "plot_design",
  "intro_design",
  "plot_refine",
  "narrative_perspective",
  "outline",
  "story_plot",
  "book_line"
]);

function isSharedDocumentSourceId(entityId: string): boolean {
  return (
    SHARED_DOCUMENT_SOURCE_IDS.has(entityId) ||
    /^(?:draft-section:|chapter_|volume_|episode_)/u.test(entityId)
  );
}

function collectSharedSourceIds(
  items?: readonly { source_id?: string | undefined }[]
): Set<string> {
  const counts = new Map<string, number>();
  for (const item of items ?? []) {
    const id = item.source_id?.trim();
    if (!id) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const shared = new Set<string>();
  for (const [id, count] of counts) {
    if (count > 1) shared.add(id);
  }
  return shared;
}

function resolveSourceRef(
  book: WorkGraphBookRef,
  graphKind: WorkGraphKind,
  sourceId?: string,
  sourceKind?: SourceKindInput,
  sharedSourceIds?: ReadonlySet<string>
): WorkGraphSourceRef | undefined {
  const entityId = sourceId?.trim();
  if (!entityId) return undefined;
  const workspace: WorkGraphSourceRef["workspace"] =
    book.projectType === "long"
      ? "long"
      : book.projectType === "mystery"
        ? "mystery"
        : "catalog";
  if (sharedSourceIds?.has(entityId) || isSharedDocumentSourceId(entityId)) {
    return { workspace, entityKind: "document", entityId };
  }
  let entityKind: WorkGraphSourceRef["entityKind"];
  switch (sourceKind) {
    case "character":
      entityKind =
        workspace === "long" ? "long_character" : "catalog_character";
      break;
    case "worldbuilding":
      entityKind =
        workspace === "long" ? "long_worldbuilding_item" : "document";
      break;
    case "worldbuilding_category":
      entityKind =
        workspace === "long" ? "long_worldbuilding_category" : "document";
      break;
    case "section":
      entityKind =
        workspace === "catalog" ? "catalog_draft_section" : "document";
      break;
    case "document":
      entityKind = "document";
      break;
    default:
      if (graphKind === "character_relation") {
        entityKind =
          workspace === "long" ? "long_character" : "catalog_character";
      } else if (workspace === "long") {
        entityKind = "long_worldbuilding_item";
      } else {
        entityKind = "document";
      }
      break;
  }
  return { workspace, entityKind, entityId };
}

function cleanStrings(items?: readonly string[]): string[] | undefined {
  if (!items) return undefined;
  const result = items.map((s) => s.trim()).filter(Boolean);
  return result.length ? [...new Set(result)] : undefined;
}

function entityNames(label: string, aliases?: readonly string[]): string[] {
  return [label, ...(aliases ?? [])].map(normalize).filter(Boolean);
}

function edgeSemanticKey(
  source: string,
  target: string,
  directed: boolean,
  label: string,
  stage?: string
): string {
  const ends = [source, target];
  if (!directed) ends.sort();
  return JSON.stringify([
    ...ends,
    directed,
    normalize(label),
    stage?.trim() ?? ""
  ]);
}

function routeSemanticKey(
  source: string,
  target: string,
  routeType: string,
  label?: string
): string {
  return JSON.stringify([source, target, routeType, normalize(label ?? "")]);
}

export function compileNetworkPatch({
  input,
  existing,
  book,
  kind,
  en
}: {
  input: ProposeNetworkParams;
  existing: WorkGraphDocument | null;
  book: WorkGraphBookRef;
  kind: Exclude<WorkGraphKind, "world_map">;
  en: boolean;
}): WorkGraphPatch {
  if (existing && existing.payload.renderer !== "network") {
    throw new Error(
      en
        ? "This graph is a geographic map (world_map). Use graph_propose_map instead."
        : "该图谱是地理图（world_map），请改用 graph_propose_map。"
    );
  }
  const payload: NetworkGraphPayload =
    existing?.payload.renderer === "network"
      ? existing.payload
      : {
          renderer: "network",
          layoutMode: "force_cluster",
          groups: [],
          nodes: [],
          edges: []
        };

  const usedIds = new Set<string>([
    ...payload.groups.map((g) => g.id),
    ...payload.nodes.map((n) => n.id),
    ...payload.edges.map((e) => e.id)
  ]);
  const allocId = makeIdAllocator(usedIds);

  // 1. Groups
  const addGroups: NetworkGraphGroup[] = [];
  const updateGroups: Array<Partial<NetworkGraphGroup> & { id: string }> = [];
  const groupById = new Map(payload.groups.map((g) => [g.id, g]));
  const groupIdByName = new Map(
    payload.groups.map((g) => [normalize(g.label), g.id])
  );
  let nextGroupOrder =
    payload.groups.reduce((max, g) => Math.max(max, g.order), -1) + 1;
  let colorCursor = payload.groups.length;
  const pickColor = (preferred?: ColorToken): ColorToken =>
    preferred ?? COLOR_CYCLE[colorCursor++ % COLOR_CYCLE.length]!;

  for (const item of input.groups ?? []) {
    const label = item.label.trim();
    const matched =
      (item.id ? groupById.get(item.id.trim()) : undefined) ??
      (() => {
        const byName = groupIdByName.get(normalize(label));
        return byName ? groupById.get(byName) : undefined;
      })();
    if (matched) {
      const change: Partial<NetworkGraphGroup> & { id: string } = {
        id: matched.id
      };
      if (label !== matched.label) change.label = label;
      if (item.color && item.color !== matched.colorToken)
        change.colorToken = item.color;
      if (Object.keys(change).length > 1) updateGroups.push(change);
      groupIdByName.set(normalize(label), matched.id);
    } else {
      const id = allocId("grp", label, item.id);
      const created: NetworkGraphGroup = {
        id,
        label,
        colorToken: pickColor(item.color),
        order: nextGroupOrder++
      };
      addGroups.push(created);
      groupById.set(id, created);
      groupIdByName.set(normalize(label), id);
    }
  }

  function resolveOrCreateGroup(token?: string): string | undefined {
    const clean = token?.trim();
    if (!clean) return undefined;
    if (groupById.has(clean)) return clean;
    const byName = groupIdByName.get(normalize(clean));
    if (byName) return byName;
    const id = allocId("grp", clean);
    const created: NetworkGraphGroup = {
      id,
      label: clean,
      colorToken: pickColor(),
      order: nextGroupOrder++
    };
    addGroups.push(created);
    groupById.set(id, created);
    groupIdByName.set(normalize(clean), id);
    return id;
  }

  // 2. Nodes (Upsert)
  const existingNodeById = new Map(payload.nodes.map((n) => [n.id, n]));
  const existingNodes = [...payload.nodes];
  const addedNodes = new Map<string, NetworkGraphNode>();
  const updatedNodes = new Map<
    string,
    Partial<NetworkGraphNode> & { id: string }
  >();
  const nodeLookup = new Map<string, string>();
  const registerNodeTokens = (
    canonicalId: string,
    label: string,
    aliases?: readonly string[],
    rawId?: string
  ) => {
    nodeLookup.set(canonicalId, canonicalId);
    if (rawId?.trim()) nodeLookup.set(rawId.trim(), canonicalId);
    for (const name of entityNames(label, aliases)) {
      nodeLookup.set(name, canonicalId);
    }
  };
  for (const n of payload.nodes) {
    registerNodeTokens(n.id, n.label, n.aliases);
  }

  const findExistingNode = (
    rawId: string | undefined,
    label: string,
    aliases: readonly string[] | undefined,
    sourceRef: WorkGraphSourceRef | undefined
  ): NetworkGraphNode | undefined => {
    const trimmedId = rawId?.trim();
    if (trimmedId && existingNodeById.has(trimmedId)) {
      return existingNodeById.get(trimmedId);
    }
    if (hasUniqueSourceRef(sourceRef)) {
      const targetKey = refKey(sourceRef);
      const byRef = existingNodes.find(
        (n) =>
          hasUniqueSourceRef(n.sourceRef) && refKey(n.sourceRef) === targetKey
      );
      if (byRef) return byRef;
    }
    const candidateNames = new Set(entityNames(label, aliases));
    return existingNodes.find(
      (n) =>
        entityNames(n.label, n.aliases).some((name) =>
          candidateNames.has(name)
        ) && !(hasUniqueSourceRef(sourceRef) && hasUniqueSourceRef(n.sourceRef))
    );
  };

  const requestedExcludePasserby =
    input.passerby_policy === "exclude"
      ? true
      : input.passerby_policy === "include"
        ? false
        : undefined;
  const excludePasserby =
    kind === "character_relation" &&
    (requestedExcludePasserby ??
      existing?.generationPolicy?.excludePasserby ??
      false);
  const skippedPasserbyTokens = new Set<string>();
  const registerSkippedPasserby = (
    label: string,
    aliases?: readonly string[],
    rawId?: string
  ) => {
    if (rawId?.trim()) skippedPasserbyTokens.add(rawId.trim());
    for (const name of entityNames(label, aliases)) {
      skippedPasserbyTokens.add(name);
    }
  };
  // Passersby already in the graph stay out of new edges and updates while excluded.
  const existingPasserbyIds = new Set(
    excludePasserby
      ? existingNodes.filter((n) => n.roleTier === "passerby").map((n) => n.id)
      : []
  );
  const replaceStages = input.stages_mode === "replace";
  const sharedNodeSourceIds = collectSharedSourceIds(input.nodes);
  for (const item of input.nodes ?? []) {
    const label = item.label.trim();
    const aliases = cleanStrings(item.aliases);
    const tags = cleanStrings(item.tags);
    const stages = cleanStrings(
      item.stages?.filter((value) => value.trim() !== "all")
    );
    if (excludePasserby && item.role_tier === "passerby") {
      registerSkippedPasserby(label, aliases, item.id);
      continue;
    }
    const sourceRef = resolveSourceRef(
      book,
      kind,
      item.source_id,
      item.source_kind,
      sharedNodeSourceIds
    );
    const groupId = resolveOrCreateGroup(item.group);
    const matched = findExistingNode(item.id, label, aliases, sourceRef);
    if (matched && existingPasserbyIds.has(matched.id)) {
      if ((item.role_tier ?? "passerby") === "passerby") {
        registerSkippedPasserby(label, aliases, item.id);
        continue;
      }
      existingPasserbyIds.delete(matched.id);
    }
    if (matched) {
      const prev = updatedNodes.get(matched.id) ?? { id: matched.id };
      const next: Partial<NetworkGraphNode> & { id: string } = { ...prev };
      if (label !== matched.label && item.id?.trim() === matched.id) {
        next.label = label;
      } else if (label !== matched.label) {
        const mergedAliases = new Set([
          ...(prev.aliases ?? matched.aliases ?? []),
          ...(aliases ?? []),
          label
        ]);
        mergedAliases.delete(matched.label);
        next.aliases = [...mergedAliases];
      }
      if (aliases) {
        const mergedAliases = new Set([
          ...(next.aliases ?? prev.aliases ?? matched.aliases ?? []),
          ...aliases
        ]);
        mergedAliases.delete(next.label ?? matched.label);
        if (mergedAliases.size) next.aliases = [...mergedAliases];
      }
      if (item.subtitle !== undefined) next.subtitle = item.subtitle;
      if (groupId !== undefined) next.groupId = groupId;
      if (item.role_tier !== undefined) next.roleTier = item.role_tier;
      if (stages) {
        const mergedStages = new Set([
          ...(replaceStages
            ? (next.stages ?? prev.stages ?? [])
            : (next.stages ?? prev.stages ?? matched.stages ?? [])),
          ...stages
        ]);
        if (mergedStages.size) next.stages = [...mergedStages];
      }
      if (item.importance !== undefined)
        next.importance = clampRank(item.importance);
      if (tags !== undefined) next.tags = tags;
      if (item.summary !== undefined) next.summary = item.summary;
      if (sourceRef !== undefined) next.sourceRef = sourceRef;
      if (Object.keys(next).length > 1) updatedNodes.set(matched.id, next);
      registerNodeTokens(matched.id, label, aliases, item.id);
      continue;
    }

    // Check if an earlier item in the same batch already added this node.
    const batchMatchId =
      (item.id?.trim() ? nodeLookup.get(item.id.trim()) : undefined) ??
      entityNames(label, aliases)
        .map((name) => nodeLookup.get(name))
        .find((id): id is string => Boolean(id && addedNodes.has(id)));
    if (batchMatchId && addedNodes.has(batchMatchId)) {
      const prev = addedNodes.get(batchMatchId)!;
      const mergedAliases = new Set([
        ...(prev.aliases ?? []),
        ...(aliases ?? []),
        ...(label !== prev.label ? [label] : [])
      ]);
      mergedAliases.delete(prev.label);
      const mergedStages = stages
        ? [...new Set([...(prev.stages ?? []), ...stages])]
        : prev.stages;
      addedNodes.set(batchMatchId, {
        ...prev,
        ...(mergedAliases.size ? { aliases: [...mergedAliases] } : {}),
        ...(item.subtitle !== undefined ? { subtitle: item.subtitle } : {}),
        ...(groupId !== undefined ? { groupId } : {}),
        ...(item.role_tier !== undefined ? { roleTier: item.role_tier } : {}),
        ...(mergedStages?.length ? { stages: mergedStages } : {}),
        ...(item.importance !== undefined
          ? { importance: clampRank(item.importance) }
          : {}),
        ...(tags !== undefined ? { tags } : {}),
        ...(item.summary !== undefined ? { summary: item.summary } : {}),
        ...(sourceRef !== undefined ? { sourceRef } : {})
      });
      registerNodeTokens(batchMatchId, label, aliases, item.id);
      continue;
    }

    const id = allocId("node", label, item.id);
    const created: NetworkGraphNode = {
      id,
      label,
      importance: clampRank(item.importance),
      origin: "agent",
      position: { x: 0, y: 0, pinned: false },
      ...(aliases ? { aliases } : {}),
      ...(item.subtitle !== undefined ? { subtitle: item.subtitle } : {}),
      ...(groupId ? { groupId } : {}),
      ...(item.role_tier ? { roleTier: item.role_tier } : {}),
      ...(stages ? { stages } : {}),
      ...(tags ? { tags } : {}),
      ...(item.summary !== undefined ? { summary: item.summary } : {}),
      ...(sourceRef ? { sourceRef } : {})
    };
    addedNodes.set(id, created);
    registerNodeTokens(id, label, aliases, item.id);
  }

  // 3. Removals
  const removeNodeIds = [
    ...new Set([
      ...(input.remove_nodes ?? [])
        .map(
          (token) =>
            nodeLookup.get(token.trim()) ??
            nodeLookup.get(normalize(token)) ??
            token.trim()
        )
        .filter((id) => existingNodeById.has(id)),
      // An explicit exclude request also clears passersby added earlier.
      ...(requestedExcludePasserby ? existingPasserbyIds : [])
    ])
  ];
  const removedNodeSet = new Set(removeNodeIds);
  const resolveNodeId = (token: string): string | undefined => {
    const trimmed = token.trim();
    const id = nodeLookup.get(trimmed) ?? nodeLookup.get(normalize(trimmed));
    return id && !removedNodeSet.has(id) ? id : undefined;
  };

  // 4. Edges (Upsert)
  const existingEdgeById = new Map(payload.edges.map((e) => [e.id, e]));
  const existingEdgeByKey = new Map(
    payload.edges.map((e) => [
      edgeSemanticKey(e.source, e.target, e.directed, e.label, e.stage),
      e
    ])
  );
  const addEdges: NetworkGraphEdge[] = [];
  const updateEdges: Array<Partial<NetworkGraphEdge> & { id: string }> = [];

  const isSkippedPasserby = (token: string) => {
    const trimmed = token.trim();
    const existingId =
      nodeLookup.get(trimmed) ?? nodeLookup.get(normalize(trimmed));
    return (
      skippedPasserbyTokens.has(trimmed) ||
      skippedPasserbyTokens.has(normalize(trimmed)) ||
      (existingId !== undefined && existingPasserbyIds.has(existingId))
    );
  };

  for (const item of input.edges ?? []) {
    const source = resolveNodeId(item.source);
    const target = resolveNodeId(item.target);
    if (!source || !target) {
      if (
        (!source && isSkippedPasserby(item.source)) ||
        (!target && isSkippedPasserby(item.target))
      ) {
        continue;
      }
      const missing = !source ? item.source : item.target;
      throw new Error(
        en
          ? `Edge "${item.label}" references unknown node "${missing}". Add it in nodes first or use an existing node id/label.`
          : `关系「${item.label}」引用了不存在的节点「${missing}」，请先在 nodes 中添加该节点或使用已有节点 ID/名称。`
      );
    }
    if (existingPasserbyIds.has(source) || existingPasserbyIds.has(target)) {
      continue;
    }
    const label = item.label.trim();
    const directed = item.direction !== "undirected";
    const stage = item.stage?.trim() || undefined;
    const key = edgeSemanticKey(source, target, directed, label, stage);
    const matched =
      (item.id?.trim() ? existingEdgeById.get(item.id.trim()) : undefined) ??
      existingEdgeByKey.get(key);
    if (matched) {
      const change: Partial<NetworkGraphEdge> & { id: string } = {
        id: matched.id
      };
      if (source !== matched.source) change.source = source;
      if (target !== matched.target) change.target = target;
      if (label !== matched.label) change.label = label;
      if (item.direction !== undefined && directed !== matched.directed)
        change.directed = directed;
      if (item.polarity !== undefined && item.polarity !== matched.polarity)
        change.polarity = item.polarity;
      if (
        item.strength !== undefined &&
        clampRank(item.strength) !== matched.strength
      )
        change.strength = clampRank(item.strength);
      if (item.relation_type !== undefined)
        change.relationType = item.relation_type.trim();
      if (stage !== undefined) change.stage = stage;
      if (item.description !== undefined) change.description = item.description;
      if (item.evidence !== undefined) change.evidence = item.evidence;
      if (Object.keys(change).length > 1) updateEdges.push(change);
      continue;
    }
    const id = allocId("edge", `${source}_${target}_${label}`, item.id);
    const created: NetworkGraphEdge = {
      id,
      source,
      target,
      label,
      directed,
      polarity: item.polarity ?? "neutral",
      strength: clampRank(item.strength),
      origin: "agent",
      ...(item.relation_type?.trim()
        ? { relationType: item.relation_type.trim() }
        : {}),
      ...(stage ? { stage } : {}),
      ...(item.description !== undefined
        ? { description: item.description }
        : {}),
      ...(item.evidence !== undefined ? { evidence: item.evidence } : {})
    };
    addEdges.push(created);
    existingEdgeById.set(id, created);
    existingEdgeByKey.set(key, created);
  }

  const removeEdgeIds = [
    ...new Set(
      (input.remove_edges ?? [])
        .map((id) => id.trim())
        .filter((id) => existingEdgeById.has(id))
    )
  ];

  const patch: WorkGraphPatch = {
    summary: input.summary,
    ...(input.layout_mode ? { layoutMode: input.layout_mode } : {}),
    ...(requestedExcludePasserby !== undefined
      ? { generationPolicy: { excludePasserby: requestedExcludePasserby } }
      : {}),
    ...(addGroups.length ? { addGroups } : {}),
    ...(updateGroups.length ? { updateGroups } : {}),
    ...(addedNodes.size ? { addNodes: [...addedNodes.values()] } : {}),
    ...(updatedNodes.size ? { updateNodes: [...updatedNodes.values()] } : {}),
    ...(removeNodeIds.length ? { removeNodeIds } : {}),
    ...(addEdges.length ? { addEdges } : {}),
    ...(updateEdges.length ? { updateEdges } : {}),
    ...(removeEdgeIds.length ? { removeEdgeIds } : {})
  };
  return WorkGraphPatchSchema.parse(patch);
}

export function compileMapPatch({
  input,
  existing,
  book,
  en
}: {
  input: ProposeMapParams;
  existing: WorkGraphDocument | null;
  book: WorkGraphBookRef;
  en: boolean;
}): {
  patch: WorkGraphPatch;
  locationZones: Map<string, GeoMapZone>;
} {
  if (existing && existing.payload.renderer !== "geo_map") {
    throw new Error(
      en
        ? `This graph is a network graph (${existing.kind}). Use graph_propose_network instead.`
        : `该图谱是关系网络图（${existing.kind}），请改用 graph_propose_network。`
    );
  }
  const payload: GeoMapPayload =
    existing?.payload.renderer === "geo_map"
      ? existing.payload
      : {
          renderer: "geo_map",
          canvasSize: { width: 1600, height: 1000 },
          mapStyle: "minimal",
          regions: [],
          locations: [],
          routes: []
        };
  const isScript = book.projectType === "script";
  const usedIds = new Set<string>([
    ...payload.regions.map((r) => r.id),
    ...payload.locations.map((l) => l.id),
    ...payload.routes.map((r) => r.id)
  ]);
  const allocId = makeIdAllocator(usedIds);

  // 1. Regions
  const rawAddRegions: GeoMapRegion[] = [];
  const updateRegions: Array<Partial<GeoMapRegion> & { id: string }> = [];
  const regionZones = new Map<string, GeoMapZone>();
  const regionById = new Map(payload.regions.map((r) => [r.id, r]));
  const regionIdByName = new Map(
    payload.regions.map((r) => [normalize(r.label), r.id])
  );
  let colorCursor = payload.regions.length;
  const pickColor = (preferred?: ColorToken): ColorToken =>
    preferred ?? COLOR_CYCLE[colorCursor++ % COLOR_CYCLE.length]!;

  for (const item of input.regions ?? []) {
    const label = item.label.trim();
    const sourceRef = resolveSourceRef(
      book,
      "world_map",
      item.source_id,
      item.source_kind
    );
    const matched =
      (item.id?.trim() ? regionById.get(item.id.trim()) : undefined) ??
      (() => {
        const byName = regionIdByName.get(normalize(label));
        return byName ? regionById.get(byName) : undefined;
      })();
    if (matched) {
      const change: Partial<GeoMapRegion> & { id: string } = { id: matched.id };
      if (label !== matched.label && item.id?.trim() === matched.id)
        change.label = label;
      if (item.color && item.color !== matched.colorToken)
        change.colorToken = item.color;
      if (item.faction_node_id !== undefined)
        change.factionNodeId = item.faction_node_id.trim();
      if (item.summary !== undefined) change.summary = item.summary;
      if (sourceRef !== undefined) change.sourceRef = sourceRef;
      if (Object.keys(change).length > 1) updateRegions.push(change);
      regionIdByName.set(normalize(label), matched.id);
    } else {
      const id = allocId("reg", label, item.id);
      const created: GeoMapRegion = {
        id,
        label,
        colorToken: pickColor(item.color),
        polygon: [],
        labelAnchor: { x: 0, y: 0 },
        ...(item.faction_node_id?.trim()
          ? { factionNodeId: item.faction_node_id.trim() }
          : {}),
        ...(item.summary !== undefined ? { summary: item.summary } : {}),
        ...(sourceRef ? { sourceRef } : {})
      };
      rawAddRegions.push(created);
      if (item.zone) regionZones.set(id, item.zone);
      regionById.set(id, created);
      regionIdByName.set(normalize(label), id);
    }
  }

  function resolveOrCreateRegion(token?: string): string | undefined {
    const clean = token?.trim();
    if (!clean) return undefined;
    if (regionById.has(clean)) return clean;
    const byName = regionIdByName.get(normalize(clean));
    if (byName) return byName;
    const id = allocId("reg", clean);
    const created: GeoMapRegion = {
      id,
      label: clean,
      colorToken: pickColor(),
      polygon: [],
      labelAnchor: { x: 0, y: 0 }
    };
    rawAddRegions.push(created);
    regionById.set(id, created);
    regionIdByName.set(normalize(clean), id);
    return id;
  }

  // 2. Locations (Upsert)
  const existingLocById = new Map(payload.locations.map((l) => [l.id, l]));
  const existingLocs = [...payload.locations];
  const addedLocs = new Map<string, GeoMapLocation>();
  const updatedLocs = new Map<
    string,
    Partial<GeoMapLocation> & { id: string }
  >();
  const locationZones = new Map<string, GeoMapZone>();
  const locLookup = new Map<string, string>();
  const registerLocTokens = (
    canonicalId: string,
    label: string,
    aliases?: readonly string[],
    rawId?: string
  ) => {
    locLookup.set(canonicalId, canonicalId);
    if (rawId?.trim()) locLookup.set(rawId.trim(), canonicalId);
    for (const name of entityNames(label, aliases)) {
      locLookup.set(name, canonicalId);
    }
  };
  for (const l of payload.locations) {
    registerLocTokens(l.id, l.label, l.aliases);
  }

  const findExistingLocation = (
    rawId: string | undefined,
    label: string,
    aliases: readonly string[] | undefined,
    sourceRef: WorkGraphSourceRef | undefined
  ): GeoMapLocation | undefined => {
    const trimmedId = rawId?.trim();
    if (trimmedId && existingLocById.has(trimmedId)) {
      return existingLocById.get(trimmedId);
    }
    if (hasUniqueSourceRef(sourceRef)) {
      const targetKey = refKey(sourceRef);
      const byRef = existingLocs.find(
        (l) =>
          hasUniqueSourceRef(l.sourceRef) && refKey(l.sourceRef) === targetKey
      );
      if (byRef) return byRef;
    }
    const candidateNames = new Set(entityNames(label, aliases));
    return existingLocs.find(
      (l) =>
        entityNames(l.label, l.aliases).some((name) =>
          candidateNames.has(name)
        ) && !(hasUniqueSourceRef(sourceRef) && hasUniqueSourceRef(l.sourceRef))
    );
  };

  const sharedLocationSourceIds = collectSharedSourceIds(input.locations);
  for (const item of input.locations ?? []) {
    const label = item.label.trim();
    const aliases = cleanStrings(item.aliases);
    const episodes = cleanStrings(item.episodes);
    const sourceRef = resolveSourceRef(
      book,
      "world_map",
      item.source_id,
      item.source_kind,
      sharedLocationSourceIds
    );
    const regionId = resolveOrCreateRegion(item.region);
    const matched = findExistingLocation(item.id, label, aliases, sourceRef);
    if (matched) {
      const prev = updatedLocs.get(matched.id) ?? { id: matched.id };
      const next: Partial<GeoMapLocation> & { id: string } = { ...prev };
      if (label !== matched.label && item.id?.trim() === matched.id) {
        next.label = label;
      } else if (label !== matched.label) {
        const mergedAliases = new Set([
          ...(prev.aliases ?? matched.aliases ?? []),
          ...(aliases ?? []),
          label
        ]);
        mergedAliases.delete(matched.label);
        next.aliases = [...mergedAliases];
      }
      if (aliases) {
        const mergedAliases = new Set([
          ...(next.aliases ?? prev.aliases ?? matched.aliases ?? []),
          ...aliases
        ]);
        mergedAliases.delete(next.label ?? matched.label);
        if (mergedAliases.size) next.aliases = [...mergedAliases];
      }
      if (item.category !== undefined) next.category = item.category;
      if (regionId !== undefined) next.regionId = regionId;
      if (item.importance !== undefined)
        next.importance = clampRank(item.importance);
      if (item.summary !== undefined) next.summary = item.summary;
      if (item.scene_count !== undefined) next.sceneCount = item.scene_count;
      if (episodes !== undefined) next.episodes = episodes;
      if (sourceRef !== undefined) next.sourceRef = sourceRef;
      if (Object.keys(next).length > 1) updatedLocs.set(matched.id, next);
      registerLocTokens(matched.id, label, aliases, item.id);
      continue;
    }

    const batchMatchId =
      (item.id?.trim() ? locLookup.get(item.id.trim()) : undefined) ??
      entityNames(label, aliases)
        .map((name) => locLookup.get(name))
        .find((id): id is string => Boolean(id && addedLocs.has(id)));
    if (batchMatchId && addedLocs.has(batchMatchId)) {
      const prev = addedLocs.get(batchMatchId)!;
      const mergedAliases = new Set([
        ...(prev.aliases ?? []),
        ...(aliases ?? []),
        ...(label !== prev.label ? [label] : [])
      ]);
      mergedAliases.delete(prev.label);
      addedLocs.set(batchMatchId, {
        ...prev,
        ...(mergedAliases.size ? { aliases: [...mergedAliases] } : {}),
        ...(item.category !== undefined ? { category: item.category } : {}),
        ...(regionId !== undefined ? { regionId } : {}),
        ...(item.importance !== undefined
          ? { importance: clampRank(item.importance) }
          : {}),
        ...(item.summary !== undefined ? { summary: item.summary } : {}),
        ...(item.scene_count !== undefined
          ? { sceneCount: item.scene_count }
          : {}),
        ...(episodes !== undefined ? { episodes } : {}),
        ...(sourceRef !== undefined ? { sourceRef } : {})
      });
      registerLocTokens(batchMatchId, label, aliases, item.id);
      continue;
    }

    const id = allocId("loc", label, item.id);
    const seedPoint =
      !regionId && item.zone
        ? geoZoneCenter(item.zone, payload.canvasSize)
        : { x: 0, y: 0 };
    if (!regionId && item.zone) locationZones.set(id, item.zone);
    const created: GeoMapLocation = {
      id,
      label,
      x: seedPoint.x,
      y: seedPoint.y,
      pinned: false,
      category: item.category ?? (isScript ? "interior" : "other"),
      importance: clampRank(item.importance),
      origin: "agent",
      ...(regionId ? { regionId } : {}),
      ...(aliases ? { aliases } : {}),
      ...(item.summary !== undefined ? { summary: item.summary } : {}),
      ...(item.scene_count !== undefined
        ? { sceneCount: item.scene_count }
        : {}),
      ...(episodes ? { episodes } : {}),
      ...(sourceRef ? { sourceRef } : {})
    };
    addedLocs.set(id, created);
    registerLocTokens(id, label, aliases, item.id);
  }

  // Generate clean polygons & label anchors for newly added regions right away
  // so deferred approval commits persist the exact zone-respecting geometry.
  let addRegions = rawAddRegions;
  if (rawAddRegions.length) {
    const laidOut = layoutGeoMapRegions(
      [...payload.regions, ...rawAddRegions],
      payload.canvasSize,
      regionZones
    );
    const byId = new Map(laidOut.map((r) => [r.id, r]));
    addRegions = rawAddRegions.map((r) => byId.get(r.id) ?? r);
  }

  // 3. Removals
  const removeRegionIds = [
    ...new Set(
      (input.remove_regions ?? [])
        .map(
          (token) =>
            (regionById.has(token.trim()) ? token.trim() : undefined) ??
            regionIdByName.get(normalize(token)) ??
            token.trim()
        )
        .filter((id) => payload.regions.some((r) => r.id === id))
    )
  ];
  const removeLocationIds = [
    ...new Set(
      (input.remove_locations ?? [])
        .map(
          (token) =>
            locLookup.get(token.trim()) ??
            locLookup.get(normalize(token)) ??
            token.trim()
        )
        .filter((id) => existingLocById.has(id))
    )
  ];
  const removedLocSet = new Set(removeLocationIds);
  const resolveLocId = (token: string): string | undefined => {
    const trimmed = token.trim();
    const id = locLookup.get(trimmed) ?? locLookup.get(normalize(trimmed));
    return id && !removedLocSet.has(id) ? id : undefined;
  };

  // 4. Routes (Upsert)
  const existingRouteById = new Map(payload.routes.map((r) => [r.id, r]));
  const existingRouteByKey = new Map(
    payload.routes.map((r) => [
      routeSemanticKey(r.source, r.target, r.routeType, r.label),
      r
    ])
  );
  const addRoutes: GeoMapRoute[] = [];
  const updateRoutes: Array<Partial<GeoMapRoute> & { id: string }> = [];

  for (const item of input.routes ?? []) {
    const source = resolveLocId(item.source);
    const target = resolveLocId(item.target);
    if (!source || !target) {
      const missing = !source ? item.source : item.target;
      throw new Error(
        en
          ? `Route "${item.label ?? `${item.source} → ${item.target}`}" references unknown location "${missing}". Add it in locations first or use an existing location id/label.`
          : `路线「${item.label ?? `${item.source} → ${item.target}`}」引用了不存在的地点「${missing}」，请先在 locations 中添加该地点或使用已有地点 ID/名称。`
      );
    }
    const routeType = item.route_type ?? (isScript ? "transition" : "road");
    const label = item.label?.trim() || undefined;
    const key = routeSemanticKey(source, target, routeType, label);
    const matched =
      (item.id?.trim() ? existingRouteById.get(item.id.trim()) : undefined) ??
      existingRouteByKey.get(key);
    if (matched) {
      const change: Partial<GeoMapRoute> & { id: string } = { id: matched.id };
      if (source !== matched.source) change.source = source;
      if (target !== matched.target) change.target = target;
      if (label !== undefined && label !== matched.label) change.label = label;
      if (
        item.route_type !== undefined &&
        item.route_type !== matched.routeType
      )
        change.routeType = item.route_type;
      if (item.travel_constraint !== undefined)
        change.travelConstraint = item.travel_constraint;
      if (Object.keys(change).length > 1) updateRoutes.push(change);
      continue;
    }
    const id = allocId(
      "route",
      `${source}_${target}_${label ?? routeType}`,
      item.id
    );
    const created: GeoMapRoute = {
      id,
      source,
      target,
      routeType,
      origin: "agent",
      ...(label ? { label } : {}),
      ...(item.travel_constraint !== undefined
        ? { travelConstraint: item.travel_constraint }
        : {})
    };
    addRoutes.push(created);
    existingRouteById.set(id, created);
    existingRouteByKey.set(key, created);
  }

  const removeRouteIds = [
    ...new Set(
      (input.remove_routes ?? [])
        .map((id) => id.trim())
        .filter((id) => existingRouteById.has(id))
    )
  ];

  const patch: WorkGraphPatch = {
    summary: input.summary,
    ...(input.map_style ? { mapStyle: input.map_style } : {}),
    ...(addRegions.length ? { addRegions } : {}),
    ...(updateRegions.length ? { updateRegions } : {}),
    ...(removeRegionIds.length ? { removeRegionIds } : {}),
    ...(addedLocs.size ? { addLocations: [...addedLocs.values()] } : {}),
    ...(updatedLocs.size ? { updateLocations: [...updatedLocs.values()] } : {}),
    ...(removeLocationIds.length ? { removeLocationIds } : {}),
    ...(addRoutes.length ? { addRoutes } : {}),
    ...(updateRoutes.length ? { updateRoutes } : {}),
    ...(removeRouteIds.length ? { removeRouteIds } : {})
  };
  return { patch: WorkGraphPatchSchema.parse(patch), locationZones };
}
