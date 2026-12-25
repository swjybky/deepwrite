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

const TARGET_MODES = ["upsert_existing", "create_new"] as const;

const nonEmpty = Type.String({ minLength: 1, maxLength: 512 });
const rank = Type.Integer({ minimum: 1, maximum: 3 });

function graphIdSchema(description: string) {
  return Type.String({
    pattern: "^graph_[a-zA-Z0-9_-]+$",
    description
  });
}

function titleSchema(description: string) {
  return Type.String({
    minLength: 1,
    maxLength: 512,
    description
  });
}

export function buildReadParams(en = false) {
  return Type.Object({
    graph_id: Type.Optional(
      graphIdSchema(
        en
          ? "Optional. Existing graph ID from graph_list. Omit and pass kind if you do not have an ID yet."
          : "可选。已有图谱的 ID（来自 graph_list）。不确定 ID 或首次查询某类图谱时可省略，改传 kind。"
      )
    ),
    kind: Type.Optional(
      StringEnum(WorkGraphKindSchema.options, {
        description: en
          ? "Optional. Graph kind to read (required when graph_id is omitted): character_relation, faction_relation, world_map, or custom_network."
          : "可选。按图谱类型读取（省略 graph_id 时必填）：character_relation、faction_relation、world_map 或 custom_network。"
      })
    ),
    include: Type.Optional(
      Type.Array(StringEnum(["changed_sources", "script_scenes"] as const), {
        description: en
          ? 'Optional extra context: "changed_sources" for text diffs since last sync, "script_scenes" for local script scenes and co-occurrences.'
          : '可选附加信息："changed_sources" 获取上次同步后的正文变更证据，"script_scenes" 获取剧本场次与角色共现。'
      })
    )
  });
}

export const readParams = buildReadParams(false);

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

export function buildProposeNetworkParams(en = false) {
  return Type.Object({
    graph_id: Type.Optional(
      graphIdSchema(
        en
          ? "Optional. Pass an existing graph ID (from graph_list) to update that specific graph. Omit when creating a new graph; the system automatically creates the graph container without requiring manual UI setup."
          : "可选。更新指定已有图谱时传入（来自 graph_list）。新建图谱时必须省略此字段，系统会自动创建图谱容器，无需用户在界面先建。"
      )
    ),
    kind: Type.Optional(
      StringEnum(NETWORK_KINDS, {
        description: en
          ? "Graph kind: character_relation, faction_relation, or custom_network. Required when omitting graph_id to create a new graph or update by kind."
          : "图谱类型：character_relation（人物关系图）、faction_relation（势力关系图）或 custom_network（自定义关系图）。省略 graph_id 新建图谱或按类型更新时必填。"
      })
    ),
    target_mode: Type.Optional(
      StringEnum(TARGET_MODES, {
        default: "upsert_existing",
        description: en
          ? 'Target mode (default "upsert_existing"). With "upsert_existing" and graph_id omitted: updates an existing graph of the same kind if present, or auto-creates a new graph container if none exists. With "create_new": skips existing graph lookup and always creates a new graph of that kind (use to create a second graph of an existing kind; omit graph_id).'
          : '目标模式，默认 "upsert_existing"。当 "upsert_existing" 且省略 graph_id 时：已有同 kind 图谱则更新，尚无则自动创建图谱容器并写入；当 "create_new" 时：跳过已有图谱查找，直接新建一张同 kind 图谱（用于已有同类图谱时再建第二张，此时不得传 graph_id）。'
      })
    ),
    title: Type.Optional(
      titleSchema(
        en
          ? "Optional. Title when creating a new graph; defaults to the standard title for its kind if omitted."
          : "可选。新建图谱时的标题；省略时使用该类型的默认标题。"
      )
    ),
    description: Type.Optional(
      Type.String({
        description: en
          ? "Optional. Brief description of the graph."
          : "可选。图谱简介或用途说明。"
      })
    ),
    summary: Type.String({
      description: en
        ? "Short summary of this creation or update, shown on the approval card and in graph history."
        : "本次创建或更新的一句话摘要，显示在审批卡与历史快照中。"
    }),
    layout_mode: Type.Optional(StringEnum(LAYOUT_MODES)),
    passerby_policy: Type.Optional(StringEnum(["include", "exclude"] as const)),
    stages_mode: Type.Optional(StringEnum(["merge", "replace"] as const)),
    groups: Type.Optional(Type.Array(networkGroupInput)),
    nodes: Type.Optional(Type.Array(networkNodeInput)),
    edges: Type.Optional(Type.Array(networkEdgeInput)),
    remove_nodes: Type.Optional(Type.Array(nonEmpty)),
    remove_edges: Type.Optional(Type.Array(nonEmpty))
  });
}

export const proposeNetworkParams = buildProposeNetworkParams(false);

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

export function buildProposeMapParams(en = false) {
  return Type.Object({
    graph_id: Type.Optional(
      graphIdSchema(
        en
          ? "Optional. Pass an existing map graph ID (from graph_list) to update that specific map. Omit when creating a new map; the system automatically creates the map container without requiring manual UI setup."
          : "可选。更新指定已有地理图时传入（来自 graph_list）。新建地理图时必须省略此字段，系统会自动创建图谱容器，无需用户在界面先建。"
      )
    ),
    target_mode: Type.Optional(
      StringEnum(TARGET_MODES, {
        default: "upsert_existing",
        description: en
          ? 'Target mode (default "upsert_existing"). With "upsert_existing" and graph_id omitted: updates an existing world_map if present, or auto-creates a new map container if none exists. With "create_new": skips existing map lookup and always creates a new world_map (use to create a second map; omit graph_id).'
          : '目标模式，默认 "upsert_existing"。当 "upsert_existing" 且省略 graph_id 时：已有地理图则更新，尚无则自动创建图谱容器并写入；当 "create_new" 时：跳过已有地理图查找，直接新建一张地理图（用于已有地理图时再建第二张，此时不得传 graph_id）。'
      })
    ),
    title: Type.Optional(
      titleSchema(
        en
          ? "Optional. Title when creating a new map; defaults to World Map / Scene Map if omitted."
          : "可选。新建地理图时的标题；省略时使用默认标题（如“地理图”/“场景地理图”）。"
      )
    ),
    description: Type.Optional(
      Type.String({
        description: en
          ? "Optional. Brief description of the map."
          : "可选。地理图简介或用途说明。"
      })
    ),
    summary: Type.String({
      description: en
        ? "Short summary of this creation or update, shown on the approval card and in graph history."
        : "本次创建或更新的一句话摘要，显示在审批卡与历史快照中。"
    }),
    map_style: Type.Optional(StringEnum(MAP_STYLES)),
    regions: Type.Optional(Type.Array(geoRegionInput)),
    locations: Type.Optional(Type.Array(geoLocationInput)),
    routes: Type.Optional(Type.Array(geoRouteInput)),
    remove_regions: Type.Optional(Type.Array(nonEmpty)),
    remove_locations: Type.Optional(Type.Array(nonEmpty)),
    remove_routes: Type.Optional(Type.Array(nonEmpty))
  });
}

export const proposeMapParams = buildProposeMapParams(false);
export type WorkGraphTargetMode = (typeof TARGET_MODES)[number];
export type ProposeNetworkParams = Static<typeof proposeNetworkParams>;
export type ProposeMapParams = Static<typeof proposeMapParams>;
export type SourceKindInput = (typeof SOURCE_KINDS)[number];
export type ColorToken = (typeof COLOR_TOKENS)[number];
