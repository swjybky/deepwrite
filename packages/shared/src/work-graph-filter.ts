import type {
  CharacterRoleTier,
  NetworkGraphNode,
  NetworkGraphPayload
} from "../../contracts/src/work-graphs";

const ROLE_TIER_SET = new Set<string>([
  "protagonist",
  "major_supporting",
  "minor_supporting",
  "passerby"
]);

export function isCharacterRoleTier(
  value: unknown
): value is CharacterRoleTier {
  return typeof value === "string" && ROLE_TIER_SET.has(value);
}

export function resolveNodeRoleTier(
  node: Pick<NetworkGraphNode, "roleTier" | "sourceRef">,
  characterGroupsById?: ReadonlyMap<string, string>
): CharacterRoleTier | undefined {
  if (node.roleTier) return node.roleTier;
  if (node.sourceRef?.entityKind === "long_character") {
    const group = characterGroupsById?.get(node.sourceRef.entityId);
    if (isCharacterRoleTier(group)) return group;
  }
  return undefined;
}

export function collectNetworkStages(
  payload: NetworkGraphPayload,
  preferredOrder: readonly string[] = [],
  extraStages: readonly (string | undefined)[] = []
): string[] {
  const raw = new Set<string>();
  const add = (value: string | undefined) => {
    const clean = value?.trim();
    if (clean && clean !== "all") raw.add(clean);
  };
  for (const extra of extraStages) add(extra);
  for (const node of payload.nodes) {
    for (const stage of node.stages ?? []) add(stage);
  }
  for (const edge of payload.edges) add(edge.stage);

  const ordered: string[] = [];
  for (const label of preferredOrder) {
    const clean = label.trim();
    if (clean && raw.has(clean)) {
      ordered.push(clean);
      raw.delete(clean);
    }
  }
  for (const rest of raw) ordered.push(rest);
  return ordered;
}

export interface NetworkGraphFilterOptions {
  stage?: string;
  polarity?: string;
  groupId?: string;
  focusNodeId?: string | null;
  visibleTiers?: ReadonlySet<CharacterRoleTier> | null;
  characterGroupsById?: ReadonlyMap<string, string>;
}

export function filterNetworkPayload(
  payload: NetworkGraphPayload,
  options: NetworkGraphFilterOptions
): NetworkGraphPayload {
  const stage = options.stage?.trim() || "";
  const polarity = options.polarity?.trim() || "";
  const groupId = options.groupId?.trim() || "";
  const focus = options.focusNodeId ?? null;
  const visibleTiers = options.visibleTiers ?? null;

  // Stage filtering: determine which nodes belong to the selected stage/volume.
  let stageNodeIds: Set<string> | null = null;
  if (stage) {
    stageNodeIds = new Set<string>();
    for (const edge of payload.edges) {
      if (edge.stage === stage) {
        stageNodeIds.add(edge.source);
        stageNodeIds.add(edge.target);
      }
    }
    for (const node of payload.nodes) {
      if (node.stages?.includes(stage)) {
        stageNodeIds.add(node.id);
      }
    }
  }

  let nodes = payload.nodes.filter((node) => {
    if (stageNodeIds && !stageNodeIds.has(node.id)) return false;
    if (groupId && node.groupId !== groupId) return false;
    if (visibleTiers) {
      const tier = resolveNodeRoleTier(node, options.characterGroupsById);
      if (tier) {
        if (!visibleTiers.has(tier)) return false;
      } else if (visibleTiers.size === 0) {
        return false;
      }
    }
    return true;
  });

  let survivingIds = new Set(nodes.map((node) => node.id));

  let edges = payload.edges.filter((edge) => {
    if (!survivingIds.has(edge.source) || !survivingIds.has(edge.target))
      return false;
    if (polarity && edge.polarity !== polarity) return false;
    if (stage) {
      const isGlobal = !edge.stage || edge.stage === "all";
      if (edge.stage !== stage && !isGlobal) return false;
    }
    return true;
  });

  if (focus) {
    const near = new Set<string>([focus]);
    edges = edges.filter((edge) => {
      if (edge.source !== focus && edge.target !== focus) return false;
      near.add(edge.source);
      near.add(edge.target);
      return true;
    });
    nodes = nodes.filter((node) => near.has(node.id));
    survivingIds = new Set(nodes.map((node) => node.id));
    edges = edges.filter(
      (edge) => survivingIds.has(edge.source) && survivingIds.has(edge.target)
    );
  }

  return {
    ...payload,
    nodes,
    edges
  };
}
