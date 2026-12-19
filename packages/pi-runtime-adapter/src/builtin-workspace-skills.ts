import {
  BUILTIN_REFINE_MANUSCRIPT_SKILL_ID,
  getBuiltinRefineManuscriptSkillMeta,
  getWorkGraphBuiltinSkillsForWorkspace,
  matchWorkGraphBuiltinSkillCommand,
  type ManualRevisionWorkspace,
  type WorkspaceRuntimeContext,
  type PromptLocale
} from "@deepwrite/contracts";
import type { LoadSkillCandidate } from "./resolve-attached-skill";

const zh = `1. 先用当前工作区的 read 查看本书手搓修改记录目录。短篇、剧本、自媒体、学术、剧本杀用 kind="manual_revision"，id 依次可选 "list"（目录）、"experience"（经验）、"latest"（最新记录）或目录里的 "mr_..."。长篇不传 kind，分别用 id="manual_revisions"、"manual_revision_experience"、"manual_revision_latest" 或 "mr_..."。若有本书沉淀经验，先读经验，再读最近 3–5 条或与目标章节最相关的记录详情。若两者都没有，明确说明本书还没有改稿样本，引导作者在编辑器工具栏开启「手搓修改记录」并保存修改，停止本次精修，绝不编造作者偏好。
2. 确认要精修的章节、小节或文稿，未指定时默认当前打开的正文。有歧义时用 ask_user_question 或简短提问确认。用 read 完整读取目标正文以取得写入凭证，读取记录或片段不能替代此步。
3. 先简列 3–5 条适用于本轮的具体精修准则，区分作者明示的理由与从改前、改后对比中观察到的规律，证据不足时不要凑数。引用「本书沉淀经验」、记录标题或来源章节。除非作者主动追问存储位置，否则不透露内部目录、文件名或路径。
4. 用当前工作区的 edit 提交最小必要修改，生成正文差异审批卡（AgentEditProposalCard）。仅精修文风、节奏、句式、动作细节和对话，保留情节事实、人物关系、关键线索、引文与数据。
5. 只读本书记录与经验，只改目标正文。禁止调用 library_write，禁止修改全局技能库或智能体团队配置。`;

const en = `1. Start with the current workspace's read tool and this book's manual revision catalog. In short, script, wemedia, academic and mystery use kind="manual_revision" with id="list" (catalog), "experience", "latest" or an "mr_..." id from the catalog. In long omit kind and use id="manual_revisions", "manual_revision_experience", "manual_revision_latest" or "mr_..." respectively. Read existing Distilled Experience first, then the latest 3–5 records or those most relevant to the target chapter. If neither source exists, explain that this book has no editing samples, guide the author to start Manual Edit Recording in the editor toolbar and save a sample, then stop. Never invent author preferences.
2. Identify the requested chapter, section or manuscript. Default to the open manuscript when clear, otherwise use ask_user_question or ask briefly. Use read on the entire target manuscript to obtain overwrite permission. Records and excerpts cannot grant it.
3. Briefly list 3–5 concrete editing principles up front, separating explicit author reasons from patterns observed in before/after comparisons. Use only supported conclusions. Cite Distilled Experience, record titles or source chapters. Never reveal internal directories, filenames or paths unless the author explicitly asks where they are stored.
4. Use the workspace's edit tool to submit minimal changes for review (AgentEditProposalCard). Refine only style, pacing, phrasing, action details and dialogue. Preserve plot facts, character relationships, clues, citations and data.
5. Read only this book's revision sources and edit only the target manuscript. Never call library_write or change the global skill library or agent teams.`;

export function creationWorkspaceBook(
  context?: WorkspaceRuntimeContext
): { workspace: ManualRevisionWorkspace; bookId: string } | undefined {
  if (!context || context.libraryWorkspace || context.subagentAuthoring)
    return undefined;
  if (context.shortWorkspace)
    return { workspace: "short", bookId: context.shortWorkspace.id };
  if (context.scriptWorkspace)
    return { workspace: "script", bookId: context.scriptWorkspace.id };
  if (context.longWorkspace)
    return { workspace: "long", bookId: context.longWorkspace.bookId };
  if (context.wemediaWorkspace)
    return { workspace: "wemedia", bookId: context.wemediaWorkspace.id };
  if (context.academicWorkspace)
    return { workspace: "academic", bookId: context.academicWorkspace.id };
  if (context.mysteryWorkspace)
    return { workspace: "mystery", bookId: context.mysteryWorkspace.bookId };
  return undefined;
}

export function withBuiltinCreationWorkspaceSkills(
  attachedSkills: readonly LoadSkillCandidate[] | undefined,
  promptLocale: PromptLocale = "zh-CN"
): LoadSkillCandidate[] {
  const meta = getBuiltinRefineManuscriptSkillMeta(promptLocale);
  return [
    {
      id: BUILTIN_REFINE_MANUSCRIPT_SKILL_ID,
      title: meta.title,
      aliases: meta.aliases,
      kind: "builtin",
      content: promptLocale === "en-US" ? en : zh
    },
    ...(attachedSkills ?? []).filter((item) => item.id !== meta.id)
  ];
}

export function manualRevisionRule(locale: PromptLocale, long = false): string {
  const target = long ? "id=manual_revisions" : "kind=manual_revision";
  return locale === "en-US"
    ? `Only for author editing habits or /Refine Manuscript from Revision Records, use read (${target}) for this book's manual revisions and Distilled Experience, have the main agent distill them via propose_distilled_experience (never library_write), and disclose internal filenames or paths only if asked where they are stored.`
    : `仅在参考作者改稿习惯或执行 /基于修改记录精修正文 时用 read（${target}）按需读取本书手搓修改记录与沉淀经验，由主智能体用 propose_distilled_experience 沉淀经验，严禁调用 library_write，除非用户主动追问存储位置，否则不透露内部文件名或路径。`;
}

export { workGraphBook } from "@deepwrite/contracts";

export function mergeBuiltinWorkGraphSkills(
  workspaceType: string,
  promptLocale: PromptLocale = "zh-CN",
  attachedSkills: readonly LoadSkillCandidate[] = []
): LoadSkillCandidate[] {
  const en = promptLocale === "en-US";
  const script = workspaceType === "script";
  const source = script
    ? en
      ? "Read cast profiles, episode .state.md and .body.md. Request include_script_scenes=true for local scenes, transitions and co-occurrences. Co-presence alone does not prove a relationship."
      : "读取角色卡与分集 .state.md、.body.md，指定 include_script_scenes=true 获取本地场次、转场和共现摘要。同场不足以证明关系。"
    : workspaceType === "long"
      ? en
        ? "Read profiles, aliases, relationships, worldbuilding, chapter ledgers and drafts by volume."
        : "按分卷读取角色档案、别名、关系、世界观、章节账本与正文。"
      : en
        ? "Read character designs or profiles, worldbuilding, plot and section drafts and states."
        : "读取人物设计或角色卡、世界观、剧情、小节正文及状态。";
  const domains = {
    character_relation: en
      ? "Trace motives, secrets, who knows what, directed ties and changing conflicts."
      : "追踪动机、秘密、信息差、关系方向与冲突演变。",
    faction_relation: en
      ? "Map membership, competing interests, alliances, rivalries and infiltrators."
      : "梳理归属、利益、同盟、敌对和内鬼链路。",
    world_map: script
      ? en
        ? "Group INT./EXT. sets by hub, count scenes and episodes, and connect actual transitions. For world_map patches, use addRegions/addLocations/addRoutes/mapStyle only (never addNodes/addEdges/addGroups/layoutMode)."
        : "归并场景群与 INT./EXT. 内外景，统计场次和剧集，按实际转场连接动线。world_map 补丁只使用 addRegions/addLocations/addRoutes/mapStyle（不要传 addNodes/addEdges/addGroups/layoutMode）。"
      : en
        ? "Map regions, relative locations, routes and travel constraints from geographic evidence. For world_map patches, use addRegions/addLocations/addRoutes/mapStyle only (never addNodes/addEdges/addGroups/layoutMode)."
        : "根据方位证据绘制区域、地点、路线和通行约束。world_map 补丁只使用 addRegions/addLocations/addRoutes/mapStyle（不要传 addNodes/addEdges/addGroups/layoutMode）。"
  };
  const builtins = getWorkGraphBuiltinSkillsForWorkspace(workspaceType).map(
    ({ id, labels, graphKind }) => {
      const target =
        graphKind ??
        (en
          ? "each requested graph, or all existing graphs"
          : "指定图谱，未指定时逐一更新已有图谱");
      return {
        id,
        title: labels[promptLocale],
        kind: "builtin",
        aliases: [id, ...Object.values(labels)].flatMap((name) => [
          name,
          "/" + name
        ]),
        content: [
          en
            ? `Use graph_list then graph_read${graphKind ? "" : " (with include_changed_sources=true)"} for ${target}. Inspect nodes, links, pinned positions, suppressedKeys and sourceCursor before proposing changes.`
            : `先调用 graph_list，再用 graph_read${graphKind ? "" : "（传入 include_changed_sources=true）"}检查${target}的节点、连线、锁定坐标、suppressedKeys 和 sourceCursor。`,
          (en ? "Use workspace list/read. " : "使用工作区 list/read。") +
            source,
          graphKind ? domains[graphKind] : Object.values(domains).join(" "),
          en
            ? "Respect the requested scope. Match sourceRef and aliases, cite evidence, preserve pinned positions and suppressedKeys. Submit only incremental graph_propose_patch changes. Never edit manuscripts, deepwrite.json or long/index.json."
            : "遵守指定范围，按 sourceRef 与别名消歧并注明依据，保留 pinned 坐标，禁止恢复 suppressedKeys。仅用 graph_propose_patch 提交增量，禁止改动正文、deepwrite.json 或 long/index.json。"
        ].join("\n")
      };
    }
  );
  return [...builtins, ...attachedSkills];
}

export function buildBuiltinWorkGraphCommandHint(
  userMessage: string,
  workspaceType: string,
  promptLocale: PromptLocale = "zh-CN"
) {
  const match = matchWorkGraphBuiltinSkillCommand(userMessage.trimStart());
  if (
    !match ||
    !getWorkGraphBuiltinSkillsForWorkspace(workspaceType).some(
      (skill) => skill.id === match.skillId
    )
  )
    return "";
  const call = `load_skill(name="${match.skillId}")`;
  return promptLocale === "en-US"
    ? `First call ${call}, then follow its graph workflow within the user's requested scope.`
    : `先调用 ${call}，再按技能步骤和用户指定范围执行图谱任务。`;
}
