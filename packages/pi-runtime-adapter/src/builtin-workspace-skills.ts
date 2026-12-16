import {
  getWorkGraphBuiltinSkillsForWorkspace,
  matchWorkGraphBuiltinSkillCommand,
  type PromptLocale
} from "@deepwrite/contracts";
import type { LoadSkillCandidate } from "./resolve-attached-skill";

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
            ? `Use graph_list then graph_read for ${target}. Inspect nodes, links, pinned positions, suppressedKeys and sourceCursor before proposing changes.`
            : `先调用 graph_list，再用 graph_read 检查${target}的节点、连线、锁定坐标、suppressedKeys 和 sourceCursor。`,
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
