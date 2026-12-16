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
import type { InjectionKey } from "vue";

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
