import type {
  WorkGraphBookRef,
  WorkGraphKind,
  WorkGraphPatch,
  WorkGraphSourceRef,
  WorkGraphPayload,
  NetworkGraphNode,
  NetworkGraphEdge,
  GeoMapRegion,
  GeoMapLocation,
  GeoMapRoute
} from "@deepwrite/contracts/renderer";
import type { InjectionKey, ComputedRef } from "vue";
import { locale } from "../i18n";
import type { OpenGraphOptions } from "../stores/workGraphStore";
import type { LongProposalChangeRow } from "./longProposalChangePresentation";

export type WorkGraphOpenMode = "docked" | "floating";

export interface WorkGraphQuickContextInput {
  activeFeature: string;
  longBookId?: string | undefined;
  longSelection?: {
    key: string;
    characterId?: string | undefined;
    worldbuildingItemId?: string | null | undefined;
    title?: string | undefined;
  } | null;
  document?: {
    domain?: string | undefined;
    workspaceType?: string | undefined;
    workspaceId?: string | undefined;
    stageId?: string | undefined;
    draftFileKind?: string | undefined;
    characterItemId?: string | undefined;
    characterFileKind?: string | undefined;
    expertSectionId?: string | undefined;
    title?: string | undefined;
  } | null;
}

export interface ResolvedWorkGraphQuickTarget {
  book: WorkGraphBookRef;
  options: OpenGraphOptions;
}

export interface WorkGraphQuickEntry {
  available: ComputedRef<boolean>;
  open: ComputedRef<boolean>;
  toggle(mode?: WorkGraphOpenMode): void;
}

export function resolveWorkGraphQuickTarget(
  input: WorkGraphQuickContextInput
): ResolvedWorkGraphQuickTarget | null {
  if (input.activeFeature === "long-workspace") {
    if (!input.longBookId) return null;
    const book: WorkGraphBookRef = {
      projectType: "long",
      projectId: input.longBookId
    };
    const selection = input.longSelection;
    if (!selection) return { book, options: {} };
    if (selection.key === "character-overview") {
      return { book, options: { kind: "character_relation" } };
    }
    if (selection.key.startsWith("character-group:")) {
      return {
        book,
        options: {
          kind: "character_relation",
          ...(selection.characterId
            ? {
                locateEntityId: selection.characterId,
                ...(selection.title ? { locateLabel: selection.title } : {})
              }
            : {})
        }
      };
    }
    const [prefix, category] = selection.key.split(":");
    if (prefix === "worldbuilding") {
      if (category === "world_factions") {
        return {
          book,
          options: {
            kind: "faction_relation",
            ...(selection.worldbuildingItemId
              ? {
                  locateEntityId: selection.worldbuildingItemId,
                  ...(selection.title ? { locateLabel: selection.title } : {})
                }
              : {})
          }
        };
      }
      if (category === "world_geography") {
        return { book, options: { kind: "world_map" } };
      }
    }
    return { book, options: {} };
  }

  if (input.activeFeature === "conversation") {
    const doc = input.document;
    if (
      !doc ||
      doc.domain !== "creation" ||
      !doc.workspaceId ||
      (doc.workspaceType !== "short" && doc.workspaceType !== "script")
    ) {
      return null;
    }
    const book: WorkGraphBookRef = {
      projectType: doc.workspaceType,
      projectId: doc.workspaceId
    };
    if (doc.stageId === "character_design" || doc.characterFileKind) {
      return {
        book,
        options: {
          kind: "character_relation",
          ...(doc.characterItemId
            ? {
                locateEntityId: doc.characterItemId,
                ...(doc.title ? { locateLabel: doc.title } : {})
              }
            : {})
        }
      };
    }
    if (doc.stageId === "worldbuilding") {
      return {
        book,
        options: {
          kind:
            doc.workspaceType === "script" ? "world_map" : "faction_relation"
        }
      };
    }
    if (
      doc.workspaceType === "script" &&
      doc.draftFileKind === "character-state"
    ) {
      return {
        book,
        options: {
          kind: "character_relation",
          ...(doc.expertSectionId ? { filterStage: doc.expertSectionId } : {})
        }
      };
    }
    return { book, options: {} };
  }

  return null;
}

export interface GraphViewContext {
  domain?: string | undefined;
  workspaceType?: string | undefined;
  stageId?: string | undefined;
  draftFileKind?: string | undefined;
  key?: string | undefined;
  role?: string | undefined;
  characterFileKind?: string | undefined;
}
export function graphKindForDocument(
  d: GraphViewContext
): WorkGraphKind | undefined {
  if (d.domain && d.domain !== "creation") return;
  if (d.draftFileKind === "body" || d.role === "body") return;
  if (d.workspaceType === "long") {
    if (
      d.key === "character-overview" ||
      (d.key?.startsWith("character-group:") && d.role === "relationships")
    )
      return "character_relation";
    const category = d.key?.split(":");
    if (category?.[0] === "worldbuilding") {
      if (category[1] === "world_factions") return "faction_relation";
      if (category[1] === "world_geography") return "world_map";
    }
  } else if (d.workspaceType === "short" || d.workspaceType === "script") {
    if (d.stageId === "draft" || d.draftFileKind)
      return d.workspaceType === "script" &&
        d.draftFileKind === "character-state"
        ? "character_relation"
        : undefined;
    if (d.stageId === "character_design" || d.characterFileKind)
      return "character_relation";
    if (d.stageId === "worldbuilding")
      return d.workspaceType === "script" ? "world_map" : "faction_relation";
  }
  return undefined;
}
export const isGraphViewTabAllowedForDocument = (d: GraphViewContext) =>
  !!graphKindForDocument(d);
export type GraphItem =
  | NetworkGraphNode
  | NetworkGraphEdge
  | GeoMapRegion
  | GeoMapLocation
  | GeoMapRoute;
export const itemType = (item: GraphItem) =>
  "position" in item
    ? "node"
    : "category" in item
      ? "location"
      : "polygon" in item
        ? "region"
        : "polarity" in item
          ? "edge"
          : "route";
export function graphItems(p: WorkGraphPayload): GraphItem[] {
  return p.renderer === "network"
    ? [...p.nodes, ...p.edges]
    : [...p.locations, ...p.routes, ...p.regions];
}

export function graphPatchAffectedIds(patch: WorkGraphPatch): string[] {
  return [
    ...(patch.addNodes ?? []).map((n) => n.id),
    ...(patch.updateNodes ?? []).map((n) => n.id),
    ...(patch.addEdges ?? []).map((e) => e.id),
    ...(patch.updateEdges ?? []).map((e) => e.id),
    ...(patch.addLocations ?? []).map((l) => l.id),
    ...(patch.updateLocations ?? []).map((l) => l.id),
    ...(patch.addRoutes ?? []).map((r) => r.id),
    ...(patch.updateRoutes ?? []).map((r) => r.id),
    ...(patch.addRegions ?? []).map((r) => r.id),
    ...(patch.updateRegions ?? []).map((r) => r.id)
  ];
}

export function graphPatchChangeRows(
  patch: WorkGraphPatch,
  before: WorkGraphPayload,
  kind?: WorkGraphKind
): LongProposalChangeRow[] {
  const en = locale.value === "en-US";
  const sep = en ? ", " : "、";
  const semi = en ? "; " : "；";
  const quote = (text: string) => (en ? `“${text}”` : `「${text}」`);
  const changed = (from: string, to: string) =>
    en ? `${quote(from)} → ${quote(to)}` : `${quote(from)}改为${quote(to)}`;
  const rows: LongProposalChangeRow[] = [];

  if (before.renderer === "network") {
    const entity =
      kind === "character_relation"
        ? en
          ? "characters"
          : "人物"
        : kind === "faction_relation"
          ? en
            ? "factions"
            : "势力"
          : en
            ? "nodes"
            : "节点";
    const beforeNodes = new Map(before.nodes.map((n) => [n.id, n]));
    const beforeEdges = new Map(before.edges.map((e) => [e.id, e]));
    const nodeLabel = (id: string) =>
      beforeNodes.get(id)?.label ??
      patch.addNodes?.find((n) => n.id === id)?.label ??
      id;

    if (patch.addNodes?.length) {
      rows.push({
        label: en ? `Added ${entity}` : `新增${entity}`,
        value: patch.addNodes.map((n) => n.label).join(sep)
      });
    }
    if (patch.updateNodes?.length) {
      const parts = patch.updateNodes.map((u) => {
        const prev = beforeNodes.get(u.id);
        if (prev && u.label && u.label !== prev.label) {
          return changed(prev.label, u.label);
        }
        return u.label ?? prev?.label ?? u.id;
      });
      rows.push({
        label: en ? `Updated ${entity}` : `修改${entity}`,
        value: parts.join(sep)
      });
    }
    if (patch.removeNodeIds?.length) {
      rows.push({
        label: en ? `Removed ${entity}` : `移除${entity}`,
        value: patch.removeNodeIds.map(nodeLabel).join(sep),
        tone: "danger"
      });
    }

    const formatEdge = (
      source: string,
      target: string,
      directed: boolean,
      label?: string
    ) => {
      const arrow = directed ? " → " : " — ";
      const base = `${nodeLabel(source)}${arrow}${nodeLabel(target)}`;
      return label
        ? en
          ? `${base} ${quote(label)}`
          : `${base}${quote(label)}`
        : base;
    };

    if (patch.addEdges?.length) {
      rows.push({
        label: en ? "Added relations" : "新增关系",
        value: patch.addEdges
          .map((e) => formatEdge(e.source, e.target, e.directed, e.label))
          .join(semi)
      });
    }
    if (patch.updateEdges?.length) {
      const parts = patch.updateEdges.map((u) => {
        const prev = beforeEdges.get(u.id);
        const source = u.source ?? prev?.source ?? "";
        const target = u.target ?? prev?.target ?? "";
        const directed = u.directed ?? prev?.directed ?? true;
        const pair =
          source && target ? formatEdge(source, target, directed) : u.id;
        if (prev && u.label && u.label !== prev.label) {
          return `${pair}${en ? ": " : "："}${changed(prev.label, u.label)}`;
        }
        const label = u.label ?? prev?.label;
        return label
          ? en
            ? `${pair} ${quote(label)}`
            : `${pair}${quote(label)}`
          : pair;
      });
      rows.push({
        label: en ? "Updated relations" : "修改关系",
        value: parts.join(semi)
      });
    }
    if (patch.removeEdgeIds?.length) {
      const parts = patch.removeEdgeIds.map((id) => {
        const prev = beforeEdges.get(id);
        return prev
          ? formatEdge(prev.source, prev.target, prev.directed, prev.label)
          : id;
      });
      rows.push({
        label: en ? "Removed relations" : "移除关系",
        value: parts.join(semi),
        tone: "danger"
      });
    }
    return rows;
  }

  const beforeLocations = new Map(before.locations.map((l) => [l.id, l]));
  const beforeRoutes = new Map(before.routes.map((r) => [r.id, r]));
  const beforeRegions = new Map(before.regions.map((r) => [r.id, r]));
  const locLabel = (id: string) =>
    beforeLocations.get(id)?.label ??
    patch.addLocations?.find((l) => l.id === id)?.label ??
    id;

  if (patch.addRegions?.length) {
    rows.push({
      label: en ? "Added regions" : "新增区域",
      value: patch.addRegions.map((r) => r.label).join(sep)
    });
  }
  if (patch.updateRegions?.length) {
    rows.push({
      label: en ? "Updated regions" : "修改区域",
      value: patch.updateRegions
        .map((u) => {
          const prev = beforeRegions.get(u.id);
          if (prev && u.label && u.label !== prev.label)
            return changed(prev.label, u.label);
          return u.label ?? prev?.label ?? u.id;
        })
        .join(sep)
    });
  }
  if (patch.addLocations?.length) {
    rows.push({
      label: en ? "Added locations" : "新增地点",
      value: patch.addLocations.map((l) => l.label).join(sep)
    });
  }
  if (patch.updateLocations?.length) {
    rows.push({
      label: en ? "Updated locations" : "修改地点",
      value: patch.updateLocations
        .map((u) => {
          const prev = beforeLocations.get(u.id);
          if (prev && u.label && u.label !== prev.label)
            return changed(prev.label, u.label);
          return u.label ?? prev?.label ?? u.id;
        })
        .join(sep)
    });
  }
  const formatRoute = (source: string, target: string, label?: string) => {
    const base = `${locLabel(source)} → ${locLabel(target)}`;
    return label
      ? en
        ? `${base} ${quote(label)}`
        : `${base}${quote(label)}`
      : base;
  };
  if (patch.addRoutes?.length) {
    rows.push({
      label: en ? "Added routes" : "新增路线",
      value: patch.addRoutes
        .map((r) => formatRoute(r.source, r.target, r.label))
        .join(semi)
    });
  }
  if (patch.updateRoutes?.length) {
    rows.push({
      label: en ? "Updated routes" : "修改路线",
      value: patch.updateRoutes
        .map((u) => {
          const prev = beforeRoutes.get(u.id);
          const source = u.source ?? prev?.source ?? "";
          const target = u.target ?? prev?.target ?? "";
          const pair =
            source && target
              ? `${locLabel(source)} → ${locLabel(target)}`
              : u.id;
          if (prev?.label && u.label && u.label !== prev.label) {
            return `${pair}${en ? ": " : "："}${changed(prev.label, u.label)}`;
          }
          const label = u.label ?? prev?.label;
          return label ? formatRoute(source, target, label) : pair;
        })
        .join(semi)
    });
  }
  if (patch.removeRegionIds?.length) {
    rows.push({
      label: en ? "Removed regions" : "移除区域",
      value: patch.removeRegionIds
        .map((id) => beforeRegions.get(id)?.label ?? id)
        .join(sep),
      tone: "danger"
    });
  }
  if (patch.removeLocationIds?.length) {
    rows.push({
      label: en ? "Removed locations" : "移除地点",
      value: patch.removeLocationIds.map(locLabel).join(sep),
      tone: "danger"
    });
  }
  if (patch.removeRouteIds?.length) {
    rows.push({
      label: en ? "Removed routes" : "移除路线",
      value: patch.removeRouteIds
        .map((id) => {
          const prev = beforeRoutes.get(id);
          return prev ? formatRoute(prev.source, prev.target, prev.label) : id;
        })
        .join(semi),
      tone: "danger"
    });
  }
  return rows;
}
export const graphJumpKey: InjectionKey<
  (
    book: WorkGraphBookRef,
    source: WorkGraphSourceRef,
    state: boolean
  ) => Promise<boolean>
> = Symbol("graphJump");
export const graphTreeKey: InjectionKey<
  (
    node: import("../types/workspace").ResourceTreeNode,
    kind?: WorkGraphKind
  ) => void
> = Symbol("graphTree");
export const graphStoreKey: InjectionKey<
  ReturnType<typeof import("../stores/workGraphStore").useWorkGraphStore>
> = Symbol("graphStore");
export const graphRebuildKey: InjectionKey<
  (book: WorkGraphBookRef, prompt: string) => Promise<boolean>
> = Symbol("graphRebuild");
export const graphAgentRunningKey: InjectionKey<ComputedRef<boolean>> =
  Symbol("graphAgentRunning");
export const graphQuickEntryKey: InjectionKey<WorkGraphQuickEntry> =
  Symbol("graphQuickEntry");
