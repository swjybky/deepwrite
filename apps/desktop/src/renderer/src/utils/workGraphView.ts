import type {
  WorkGraphBookRef,
  WorkGraphKind,
  WorkGraphSourceRef,
  WorkGraphPayload,
  NetworkGraphNode,
  NetworkGraphEdge,
  GeoMapRegion,
  GeoMapLocation,
  GeoMapRoute
} from "@deepwrite/contracts/renderer";
import type { InjectionKey, ComputedRef } from "vue";
import type { OpenGraphOptions } from "../stores/workGraphStore";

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
  hasPendingPatch: ComputedRef<boolean>;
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
export const graphQuickEntryKey: InjectionKey<WorkGraphQuickEntry> =
  Symbol("graphQuickEntry");
