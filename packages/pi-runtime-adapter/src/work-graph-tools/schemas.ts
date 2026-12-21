import {
  CHARACTER_ROLE_TIERS,
  WorkGraphKindSchema
} from "@deepwrite/contracts";
import { GEO_MAP_ZONES } from "@deepwrite/shared";
import { Type, type Static } from "typebox";
import { StringEnum } from "../string-enum";

const COLOR_TOKENS = [
  "accent",
  "success",
  "warning",
  "danger",
  "neutral",
  "purple",
  "teal"
] as const;

const NETWORK_KINDS = [
  "character_relation",
  "faction_relation",
  "custom_network"
] as const;

const LAYOUT_MODES = ["force_cluster", "radial_ego", "hierarchical"] as const;
const POLARITIES = ["positive", "negative", "neutral", "complex"] as const;
const DIRECTIONS = ["directed", "undirected"] as const;
const SOURCE_KINDS = [
  "character",
  "worldbuilding",
  "worldbuilding_category",
  "section",
  "document"
] as const;
const MAP_STYLES = ["minimal", "parchment", "grid"] as const;
const LOCATION_CATEGORIES = [
  "capital",
  "city",
  "sect",
  "landmark",
  "hazard",
  "interior",
  "exterior",
  "set_hub",
  "other"
] as const;
const ROUTE_TYPES = [
  "road",
  "sea",
  "secret",
  "border",
  "portal",
  "transition"
] as const;

const graphId = Type.String({ pattern: "^graph_[a-zA-Z0-9_-]+$" });
const nonEmpty = Type.String({ minLength: 1, maxLength: 512 });
const rank = Type.Integer({ minimum: 1, maximum: 3 });

export const readParams = Type.Object({
  graph_id: Type.Optional(graphId),
  kind: Type.Optional(StringEnum(WorkGraphKindSchema.options)),
  include: Type.Optional(
    Type.Array(StringEnum(["changed_sources", "script_scenes"] as const))
  )
});

const networkGroupInput = Type.Object({
  id: Type.Optional(nonEmpty),
  label: nonEmpty,
  color: Type.Optional(StringEnum(COLOR_TOKENS))
});

const networkNodeInput = Type.Object({
  id: Type.Optional(nonEmpty),
  label: nonEmpty,
  aliases: Type.Optional(Type.Array(nonEmpty)),
  subtitle: Type.Optional(Type.String()),
  group: Type.Optional(nonEmpty),
  role_tier: Type.Optional(StringEnum(CHARACTER_ROLE_TIERS)),
  stages: Type.Optional(Type.Array(nonEmpty)),
  importance: Type.Optional(rank),
  tags: Type.Optional(Type.Array(nonEmpty)),
  summary: Type.Optional(Type.String()),
  source_id: Type.Optional(nonEmpty),
  source_kind: Type.Optional(StringEnum(SOURCE_KINDS))
});

const networkEdgeInput = Type.Object({
  id: Type.Optional(nonEmpty),
  source: nonEmpty,
  target: nonEmpty,
  label: nonEmpty,
  direction: Type.Optional(StringEnum(DIRECTIONS)),
  polarity: Type.Optional(StringEnum(POLARITIES)),
  strength: Type.Optional(rank),
  relation_type: Type.Optional(nonEmpty),
  stage: Type.Optional(nonEmpty),
  description: Type.Optional(Type.String()),
  evidence: Type.Optional(Type.String())
});

export const proposeNetworkParams = Type.Object({
  graph_id: Type.Optional(graphId),
  kind: Type.Optional(StringEnum(NETWORK_KINDS)),
  title: Type.Optional(nonEmpty),
  description: Type.Optional(Type.String()),
  summary: Type.String(),
  layout_mode: Type.Optional(StringEnum(LAYOUT_MODES)),
  passerby_policy: Type.Optional(StringEnum(["include", "exclude"] as const)),
  stages_mode: Type.Optional(StringEnum(["merge", "replace"] as const)),
  groups: Type.Optional(Type.Array(networkGroupInput)),
  nodes: Type.Optional(Type.Array(networkNodeInput)),
  edges: Type.Optional(Type.Array(networkEdgeInput)),
  remove_nodes: Type.Optional(Type.Array(nonEmpty)),
  remove_edges: Type.Optional(Type.Array(nonEmpty))
});

const geoRegionInput = Type.Object({
  id: Type.Optional(nonEmpty),
  label: nonEmpty,
  zone: Type.Optional(StringEnum(GEO_MAP_ZONES)),
  color: Type.Optional(StringEnum(COLOR_TOKENS)),
  faction_node_id: Type.Optional(nonEmpty),
  summary: Type.Optional(Type.String()),
  source_id: Type.Optional(nonEmpty),
  source_kind: Type.Optional(StringEnum(SOURCE_KINDS))
});

const geoLocationInput = Type.Object({
  id: Type.Optional(nonEmpty),
  label: nonEmpty,
  category: Type.Optional(StringEnum(LOCATION_CATEGORIES)),
  region: Type.Optional(nonEmpty),
  zone: Type.Optional(StringEnum(GEO_MAP_ZONES)),
  importance: Type.Optional(rank),
  aliases: Type.Optional(Type.Array(nonEmpty)),
  summary: Type.Optional(Type.String()),
  scene_count: Type.Optional(Type.Integer({ minimum: 0 })),
  episodes: Type.Optional(Type.Array(nonEmpty)),
  source_id: Type.Optional(nonEmpty),
  source_kind: Type.Optional(StringEnum(SOURCE_KINDS))
});

const geoRouteInput = Type.Object({
  id: Type.Optional(nonEmpty),
  source: nonEmpty,
  target: nonEmpty,
  label: Type.Optional(nonEmpty),
  route_type: Type.Optional(StringEnum(ROUTE_TYPES)),
  travel_constraint: Type.Optional(Type.String())
});

export const proposeMapParams = Type.Object({
  graph_id: Type.Optional(graphId),
  title: Type.Optional(nonEmpty),
  description: Type.Optional(Type.String()),
  summary: Type.String(),
  map_style: Type.Optional(StringEnum(MAP_STYLES)),
  regions: Type.Optional(Type.Array(geoRegionInput)),
  locations: Type.Optional(Type.Array(geoLocationInput)),
  routes: Type.Optional(Type.Array(geoRouteInput)),
  remove_regions: Type.Optional(Type.Array(nonEmpty)),
  remove_locations: Type.Optional(Type.Array(nonEmpty)),
  remove_routes: Type.Optional(Type.Array(nonEmpty))
});

export type ReadGraphParams = Static<typeof readParams>;
export type ProposeNetworkParams = Static<typeof proposeNetworkParams>;
export type ProposeMapParams = Static<typeof proposeMapParams>;
export type SourceKindInput = (typeof SOURCE_KINDS)[number];
export type ColorToken = (typeof COLOR_TOKENS)[number];
