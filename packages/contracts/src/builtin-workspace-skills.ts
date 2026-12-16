import type { WorkspaceRuntimeContext } from "./session/runtime";
import type { WorkGraphBookRef, WorkGraphKind } from "./work-graphs";

export const BUILTIN_REFINE_MANUSCRIPT_SKILL_ID =
  "builtin:refine-manuscript-from-manual-revisions";
const translations = {
  "zh-CN": {
    title: "基于修改记录精修正文",
    detail: "读取本书手搓修改记录与沉淀经验，按你的真实改稿习惯精修当前正文",
    searchAliases: [
      "手搓",
      "修改记录",
      "精修",
      "润色",
      "manual",
      "revision",
      "refine"
    ],
    builtinBadge: "内置"
  },
  "en-US": {
    title: "Refine Manuscript from Revision Records",
    detail:
      "Read this book's manual revision records & distilled experience to refine the manuscript in your style",
    searchAliases: [
      "refine",
      "revision",
      "manual",
      "polish",
      "手搓",
      "修改记录"
    ],
    builtinBadge: "Built-in"
  }
} as const;

export function getBuiltinRefineManuscriptSkillMeta(locale: string) {
  return {
    id: BUILTIN_REFINE_MANUSCRIPT_SKILL_ID,
    aliases: [
      translations["zh-CN"].title,
      translations["en-US"].title,
      BUILTIN_REFINE_MANUSCRIPT_SKILL_ID
    ],
    ...translations[locale === "en-US" ? "en-US" : "zh-CN"]
  };
}

const common = {
  isBuiltin: true,
  pinned: true,
  existingDescriptions: {
    "zh-CN": "增量更新已有图谱，保留手动锁定位置",
    "en-US": "Update the existing graph while preserving pinned positions."
  }
} as const;
const all = ["long", "short", "script"] as const;
type Workspace = (typeof all)[number];
type Labels = Record<"zh-CN" | "en-US", string>;
export const WORK_GRAPH_BUILTIN_SKILLS = [
  {
    ...common,
    id: "builtin.work_graph.character",
    workspaces: all,
    graphKind: "character_relation",
    labels: { "zh-CN": "生成人物关系图", "en-US": "generate-character-graph" },
    descriptions: {
      "zh-CN": "从人物设定与正文中提取角色关系",
      "en-US": "Map character relationships from profiles and scenes."
    },
    searchAliases: [
      "character",
      "relation",
      "renwu",
      "人物",
      "关系",
      "角色",
      "cast"
    ]
  },
  {
    ...common,
    id: "builtin.work_graph.faction",
    workspaces: all,
    graphKind: "faction_relation",
    labels: { "zh-CN": "生成势力关系图", "en-US": "generate-faction-graph" },
    descriptions: {
      "zh-CN": "梳理组织、家族与阵营之间的关系",
      "en-US": "Map alliances and rivalries among groups and families."
    },
    searchAliases: [
      "faction",
      "organization",
      "camp",
      "shili",
      "势力",
      "阵营",
      "宗门",
      "家族"
    ]
  },
  {
    ...common,
    id: "builtin.work_graph.world_map",
    workspaces: ["long", "short"],
    graphKind: "world_map",
    labels: { "zh-CN": "生成地理图", "en-US": "generate-world-map" },
    descriptions: {
      "zh-CN": "从世界观与正文中提取区域、地点和路线",
      "en-US": "Map regions, locations and routes from your story."
    },
    searchAliases: ["map", "world", "geography", "dili", "地理", "地图", "疆域"]
  },
  {
    ...common,
    id: "builtin.work_graph.scene_map",
    workspaces: ["script"],
    graphKind: "world_map",
    labels: { "zh-CN": "生成场景地理图", "en-US": "generate-scene-map" },
    descriptions: {
      "zh-CN": "从剧本场次提取内外景与转场动线",
      "en-US": "Map interior and exterior sets and transitions between scenes."
    },
    searchAliases: [
      "scene",
      "location",
      "set",
      "map",
      "changjing",
      "场景",
      "地理",
      "内景",
      "外景"
    ]
  },
  {
    ...common,
    id: "builtin.work_graph.update",
    workspaces: all,
    graphKind: null,
    labels: { "zh-CN": "更新作品图谱", "en-US": "update-work-graphs" },
    descriptions: {
      "zh-CN": "按最新内容增量更新全部或指定图谱",
      "en-US": "Update all or selected graphs from the latest changes."
    },
    searchAliases: [
      "update",
      "sync",
      "refresh",
      "graph",
      "gengxin",
      "更新",
      "图谱",
      "增量"
    ]
  }
] as const satisfies readonly (typeof common & {
  id: string;
  workspaces: readonly Workspace[];
  graphKind: WorkGraphKind | null;
  labels: Labels;
  descriptions: Labels;
  searchAliases: readonly string[];
})[];
export const WORK_GRAPH_BUILTIN_SKILL_IDS = WORK_GRAPH_BUILTIN_SKILLS.map(
  (skill) => skill.id
);
export type WorkGraphBuiltinSkillId =
  (typeof WORK_GRAPH_BUILTIN_SKILL_IDS)[number];
export function getWorkGraphBuiltinSkillsForWorkspace(workspaceType: string) {
  return WORK_GRAPH_BUILTIN_SKILLS.filter((skill) =>
    skill.workspaces.some((type) => type === workspaceType)
  );
}
export function matchWorkGraphBuiltinSkillCommand(text: string) {
  const command = /^\/([^\s]+)/u.exec(text);
  if (!command) return null;
  const skill = WORK_GRAPH_BUILTIN_SKILLS.find((item) =>
    Object.values(item.labels).some((label) => label === command[1])
  );
  return skill
    ? {
        skillId: skill.id,
        graphKind: skill.graphKind,
        remainder: text.slice(command[0].length).trim()
      }
    : null;
}

export function workGraphBook(
  context?: WorkspaceRuntimeContext
): WorkGraphBookRef | undefined {
  if (context?.longWorkspace)
    return { projectType: "long", projectId: context.longWorkspace.bookId };
  if (context?.scriptWorkspace)
    return { projectType: "script", projectId: context.scriptWorkspace.id };
  if (context?.shortWorkspace)
    return { projectType: "short", projectId: context.shortWorkspace.id };
  return undefined;
}
