import type { WorkspaceRuntimeContext } from "./session/runtime";
import type { WorkGraphBookRef, WorkGraphKind } from "./work-graphs";
import type { PromptLocale } from "./prompt-locale-constants";

export const BUILTIN_REFINE_MANUSCRIPT_SKILL_ID =
  "builtin:refine-manuscript-from-manual-revisions";
const translations = {
  "zh-CN": {
    title: "基于修改记录精修正文",
    detail: "读取本书手搓修改记录与沉淀经验，按你的真实改稿习惯精修正文",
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

const refineZh = `1. 先确认要精修的正文章节、小节、剧集或文稿：若作者已在消息中指明目标，直接以指定目标为准；未指明时，仅当当前处于「正文」阶段且已打开具体正文，直接选定当前打开的那一章/小节/剧集；若当前处于其他阶段（如世界观、人物、剧情、连续性等，即使上下文里带有当前章卡或定位信息）或未打开具体正文且作者未指明目标，不要猜测，也严禁调用 ask_user_question，直接在对话回复中简短询问作者要精修哪一章或哪一节，待作者回复后再继续。
2. 目标确认后，先用当前工作区的 read 查看本书手搓修改记录目录。短篇、剧本、自媒体、学术、剧本杀用 kind="manual_revision"，id 依次可选 "list"（目录）、"experience"（经验）、"latest"（最新记录）或目录里的 "mr_..."。长篇不传 kind，分别用 id="manual_revisions"、"manual_revision_experience"、"manual_revision_latest" 或 "mr_..."。若有本书沉淀经验，先读经验，再读最近 3–5 条或与目标章节最相关的记录详情。若两者都没有，明确说明本书还没有改稿样本，引导作者在编辑器工具栏开启「手搓修改记录」并保存修改，停止本次精修，绝不编造作者偏好。
3. 用 read 完整读取目标正文以取得写入凭证，读取记录或片段不能替代此步。
4. 先简列 3–5 条适用于本轮的具体精修准则，区分作者明示的理由与从改前、改后对比中观察到的规律，证据不足时不要凑数。引用「本书沉淀经验」、记录标题或来源章节。除非作者主动追问存储位置，否则不透露内部目录、文件名或路径。
5. 用当前工作区的 edit 提交最小必要修改，生成正文差异审批卡（AgentEditProposalCard）。仅精修文风、节奏、句式、动作细节和对话，保留情节事实、人物关系、关键线索、引文与数据。
6. 只读本书记录与经验，只改目标正文。禁止调用 library_write，禁止修改全局技能库或智能体团队配置。`;

const refineEn = `1. First confirm the target manuscript chapter, section or episode: if the author already named one in their message, use that target; otherwise, only when the current stage is the manuscript/draft stage with a specific manuscript open, directly select that open chapter, section or episode. If the current stage is another stage (such as worldbuilding, characters, plot or continuity—even if a chapter card or focus appears in context) or no manuscript is open and the author did not specify a target, do not guess and never call ask_user_question—ask the author directly in a brief plain-text reply which chapter or section to refine, then wait for their answer before proceeding.
2. Once the target is clear, start with the current workspace's read tool and this book's manual revision catalog. In short, script, wemedia, academic and mystery use kind="manual_revision" with id="list" (catalog), "experience", "latest" or an "mr_..." id from the catalog. In long omit kind and use id="manual_revisions", "manual_revision_experience", "manual_revision_latest" or "mr_..." respectively. Read existing Distilled Experience first, then the latest 3–5 records or those most relevant to the target chapter. If neither source exists, explain that this book has no editing samples, guide the author to start Manual Edit Recording in the editor toolbar and save a sample, then stop. Never invent author preferences.
3. Use read on the entire target manuscript to obtain overwrite permission. Records and excerpts cannot grant it.
4. Briefly list 3–5 concrete editing principles up front, separating explicit author reasons from patterns observed in before/after comparisons. Use only supported conclusions. Cite Distilled Experience, record titles or source chapters. Never reveal internal directories, filenames or paths unless the author explicitly asks where they are stored.
5. Use the workspace's edit tool to submit minimal changes for review (AgentEditProposalCard). Refine only style, pacing, phrasing, action details and dialogue. Preserve plot facts, character relationships, clues, citations and data.
6. Read only this book's revision sources and edit only the target manuscript. Never call library_write or change the global skill library or agent teams.`;

/** The refine workflow mounted by in-process load_skill and external mappings. */
export function getBuiltinRefineManuscriptSkillInstructions(
  promptLocale: PromptLocale = "zh-CN"
) {
  return promptLocale === "en-US" ? refineEn : refineZh;
}

/**
 * External main agents receive the workflow up front instead of through
 * load_skill, so the trigger condition and main-agent ownership travel with it.
 */
export function getExternalManualRevisionSkillRules(
  promptLocale: PromptLocale = "zh-CN"
) {
  const en = promptLocale === "en-US";
  const meta = getBuiltinRefineManuscriptSkillMeta(promptLocale);
  return [
    en
      ? `## Built-in manual revision skill\nUse this workflow only when the author asks you to follow their editing habits, distill editing experience, or runs /${meta.title}. Do not read manual revision records for other requests. You are the main agent: call propose_distilled_experience yourself and never delegate it to a subagent.`
      : `## 内置手搓精修技能\n仅在作者要求参考改稿习惯、沉淀改稿经验或执行 /${meta.title} 时使用以下流程，其他请求不要主动读取手搓修改记录。你是本轮主智能体，propose_distilled_experience 只能由你直接调用，不要委派给子智能体。`,
    `### ${meta.title} (${BUILTIN_REFINE_MANUSCRIPT_SKILL_ID})\n${getBuiltinRefineManuscriptSkillInstructions(promptLocale)}`
  ].join("\n\n");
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

/**
 * The portable instructions shared by the in-process and external main-agent
 * adapters. Keep graph generation on the main agent by describing the same
 * graph tools wherever the built-in skill is mounted.
 */
export function getWorkGraphBuiltinSkillInstructions(
  workspaceType: string,
  graphKind: WorkGraphKind | null,
  promptLocale: PromptLocale = "zh-CN"
) {
  const en = promptLocale === "en-US";
  const script = workspaceType === "script";
  const source = script
    ? en
      ? "Read cast profiles, episode .state.md and .body.md. Read with include: ['script_scenes'] for local scenes, transitions and co-occurrences. Co-presence alone does not prove a relationship."
      : "读取角色卡与分集 .state.md、.body.md，读取时在 include 中加入 script_scenes 获取本地场次、转场和共现摘要。同场不足以证明关系。"
    : workspaceType === "long"
      ? en
        ? "Read profiles, aliases, relationships, worldbuilding, chapter ledgers and drafts by volume."
        : "按分卷读取角色档案、别名、关系、世界观、章节账本与正文。"
      : en
        ? "Read character designs or profiles, worldbuilding, plot and section drafts and states."
        : "读取人物设计或角色卡、世界观、剧情、小节正文及状态。";
  const domains = {
    character_relation: en
      ? "Trace motives, secrets, who knows what, directed ties and changing conflicts. Assign every character node a role_tier (protagonist, major_supporting, minor_supporting, passerby; follow long-book character groups when matched) and record appearing volumes/stages in node stages and edge stage (use exact volume titles for long books); stages are added to existing ones, so pass stages_mode='replace' when rebuilding or correcting a node's full stage list. If the user asks to exclude passersby or the graph has passerby_policy='exclude', pass passerby_policy='exclude' and omit passerby characters and their edges."
      : "追踪动机、秘密、信息差、关系方向与冲突演变。为每个人物节点标注 role_tier（protagonist 主角 / major_supporting 主要配角 / minor_supporting 次要配角 / passerby 路人；长篇优先沿用角色卡分组），并在节点 stages 与关系边 stage 中标注所属分卷/阶段（长篇严格使用作品分卷标题）；stages 默认在已有阶段上追加，全量重建或纠正某人物完整阶段时请传 stages_mode='replace'。若用户要求排除路人或图谱已开启 passerby_policy='exclude'，请传 passerby_policy='exclude' 并严格跳过路人角色及其连线（全量重建时可一并移除已有路人节点）。",
    faction_relation: en
      ? "Map membership, competing interests, alliances, rivalries and infiltrators."
      : "梳理归属、利益、同盟、敌对和内鬼链路。",
    world_map: script
      ? en
        ? "Group INT./EXT. sets by hub, count scenes and episodes, and connect actual transitions with graph_propose_map."
        : "归并场景群与 INT./EXT. 内外景，统计场次和剧集，用 graph_propose_map 按实际转场连接动线。"
      : en
        ? "Map regions (with optional zone compass hints), locations, routes and travel constraints from geographic evidence with graph_propose_map."
        : "根据方位证据用 graph_propose_map 绘制区域（可用 zone 标明大致方位）、地点、路线和通行约束。",
    custom_network: en
      ? "Map the requested custom entities and their grounded links."
      : "根据用户指定的实体类型和正文证据梳理自定义关系。"
  } satisfies Record<WorkGraphKind, string>;
  const writeTool =
    graphKind === "world_map"
      ? "graph_propose_map"
      : graphKind
        ? "graph_propose_network"
        : en
          ? "graph_propose_network (network graphs) or graph_propose_map (maps)"
          : "graph_propose_network（关系网络图）或 graph_propose_map（地理/场景图）";
  const target = graphKind
    ? en
      ? `the ${graphKind} graph`
      : `指定的${graphKind}图谱`
    : en
      ? "each requested graph, or all existing graphs"
      : "指定图谱，未指定时逐一更新已有图谱";
  const createArgsHint =
    graphKind === "world_map"
      ? en
        ? "with optional title"
        : "可选 title"
      : graphKind
        ? en
          ? `with kind="${graphKind}" and optional title`
          : `传 kind="${graphKind}"，可选 title`
        : en
          ? "with kind for network graphs and optional title"
          : "关系图传 kind，可选 title";
  return [
    en
      ? graphKind
        ? `Use graph_list then graph_read for ${target} to inspect existing entities and links before proposing changes. If graph_list is empty or graph_read returns exists: false (no matching graph yet), do not ask the user to create a container in the UI—call ${writeTool} directly without graph_id (${createArgsHint}) to auto-create the graph and write content. If a graph of this kind already exists and the user asks to create another one, omit graph_id and pass target_mode="create_new".`
        : `Use graph_list then graph_read with include: ["changed_sources"] for each requested graph to inspect existing items and recent text changes. If graph_list is empty or graph_read returns exists: false, call the proposal tool directly without graph_id (${createArgsHint}) to auto-create the graph and write content; to create an additional graph of an existing kind, omit graph_id and pass target_mode="create_new".`
      : graphKind
        ? `先调用 graph_list，再用 graph_read 查看${target}已有的实体与连线。若 graph_list 为空或 graph_read 返回 exists: false（尚无对应图谱），切勿要求用户在界面手动建图，直接不传 graph_id 调用 ${writeTool}（${createArgsHint}）即可自动创建图谱容器并写入；若已有同类图谱但用户要求新建另一张，省略 graph_id 并传 target_mode="create_new"。`
        : `先调用 graph_list，再用 graph_read（include 加入 changed_sources）查看每个指定图谱的现有内容和最新正文变更。若 graph_list 为空或 graph_read 返回 exists: false，直接不传 graph_id 调用提议工具（${createArgsHint}）即可自动建图并写入；已有同类图谱时如需新建另一张，省略 graph_id 并传 target_mode="create_new"。`,
    (en ? "Use workspace list/read. " : "使用工作区 list/read。") + source,
    graphKind ? domains[graphKind] : Object.values(domains).join(" "),
    en
      ? `Respect the requested scope, cite evidence, and pass source_id when matching a known profile/entry. Submit graph creation or incremental upsert changes with ${writeTool} (layout, coordinates, pins and deletions are handled automatically). Never edit manuscripts, deepwrite.json or long/index.json for graph work.`
      : `遵守指定范围并注明依据，匹配到角色卡或设定条目时可附带 source_id。用 ${writeTool} 提交新建图谱或增量更新（排版、坐标、锁定位置与已删项均由系统自动维护）。图谱任务禁止改动正文、deepwrite.json 或 long/index.json。`
  ].join("\n");
}
export const WORK_GRAPH_EXCLUDE_PASSERBY_DIRECTIVE = {
  "zh-CN": "排除路人",
  "en-US": "exclude passersby"
} as const satisfies Record<PromptLocale, string>;

const EXCLUDE_PASSERBY_PATTERN =
  /(?:排除|过滤|忽略|不包含|不含|不要|去掉)(?:所有)?路人(?:角色)?|\b(?:exclude|hide|omit|skip|no)\s+passers?by\b/iu;

export function hasWorkGraphExcludePasserbyDirective(text: string): boolean {
  return EXCLUDE_PASSERBY_PATTERN.test(text);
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
