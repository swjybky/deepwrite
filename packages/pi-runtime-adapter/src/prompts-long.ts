import type { LongWorkspaceRuntimeContext } from "@deepwrite/contracts";

import {
  renderLongCharacterDirectory,
  renderLongCharacterTypeDirectory,
  renderLongWorldbuildingDirectory,
  renderLongWorldbuildingScopeDirectory
} from "./prompts-long-directory";
import { renderLongPlotNavigation } from "./prompts-long-navigation";

import { renderLongCurrentPosition } from "./prompts-long-position";

export { buildLongRuntimeToolBoundary } from "./prompts-long-rules";

/** External agents use list to expand these entry points on each turn. */
export function renderExternalLongWorkspaceContext(
  workspace: LongWorkspaceRuntimeContext | undefined,
  english: boolean
): string {
  if (!workspace) return "";
  const { navigation, plotFocus } = workspace;
  const chapterId = workspace.activeChapterCardId ?? plotFocus?.chapterCardId;
  const chapter = navigation.chapterCards.find(({ id }) => id === chapterId);
  const volume = navigation.volumes.find(
    ({ id }) => id === (chapter?.volumeId ?? plotFocus?.volumeId)
  );
  const stages: Record<
    LongWorkspaceRuntimeContext["activeRoot"],
    { zh: string; en: string }
  > = {
    worldbuilding: { zh: "世界观", en: "worldbuilding" },
    character_design: { zh: "人物", en: "characters" },
    plot_design: { zh: "剧情", en: "plot" },
    draft: { zh: "正文", en: "manuscript" },
    continuity_ledger: { zh: "连续性", en: "continuity" }
  };
  const stage = stages[workspace.activeRoot];
  const location = [volume, chapter]
    .filter((entry) => entry !== undefined)
    .map(({ title, id }) => `${title} (${id})`)
    .join(" / ");
  const volumes = [...navigation.volumes]
    .sort(
      (left, right) =>
        left.order - right.order || left.id.localeCompare(right.id)
    )
    .map(({ title, id }) => `- ${title} (scope_id=${id})`)
    .join("\n");
  return [
    `${english ? "Current stage: " : "当前阶段："}${english ? stage.en : stage.zh}`,
    location && `${english ? "Current location: " : "当前位置："}${location}`,
    chapter &&
      (english
        ? `Chapter card: read(id="${chapter.id}", document="card"). Manuscript: read(id="${chapter.id}", document="body").`
        : `本章章卡用 read(id="${chapter.id}", document="card") 读取，正文用 read(id="${chapter.id}", document="body") 读取。`),
    workspace.agentsMd?.trim() &&
      `${english ? "Work instructions" : "作品说明"} (AGENTS.md):\n${workspace.agentsMd.trim()}`,
    english
      ? "Use a category, character type or volume ID below as list(scope_id). book_line lists plot events and foreshadowing."
      : "将下面的分类、人物类型或分卷 ID 传给 list(scope_id) 查看其下的条目。book_line 列出全书故事事件和伏笔线。",
    `${english ? "Worldbuilding categories" : "世界观分类"}\n${renderLongWorldbuildingScopeDirectory(navigation, english)}`,
    `${english ? "Character types" : "人物类型"}\n${renderLongCharacterTypeDirectory(navigation, english)}`,
    `${english ? "Volumes" : "分卷"}\n${volumes || (english ? "- No volumes" : "- 暂无分卷")}`
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Fixed-context block injected on the first turn of a long-form run. */
export function buildLongFixedContextLines(
  longWorkspace: LongWorkspaceRuntimeContext
): string[] {
  return [
    `长篇作品: 《${longWorkspace.title}》`,
    longWorkspace.agentsMd?.trim()
      ? `【长篇上下文（AGENTS.md）】\n${longWorkspace.agentsMd.trim()}`
      : "",
    `【世界观条目列表（发送时快照）】\n${renderLongWorldbuildingDirectory(
      longWorkspace.worldbuildingDirectory,
      longWorkspace.navigation
    )}`,
    `【人物设计列表（发送时快照）】\n${renderLongCharacterDirectory(
      longWorkspace.navigation
    )}\n新建人物或修改人物类型时只能使用目录中的 type_id；移动已有的人物用 edit(id=<人物 id>, meta={type_id:<目标类型 id>}, summary=<说明>)，仅修改人物信息时无需 document。人物类型目录的新增、改名和删除只能由用户在结构管理中维护。需要某类完整人物列表时调用 list（stage=character, scope_id=<type_id>）。`,
    `【长篇结构导航（发送时快照；条目正文与最新内容请通过工具读取）】\n${renderLongPlotNavigation(
      longWorkspace.navigation,
      longWorkspace.activeChapterCardId
    )}`,
    renderLongCurrentPosition(longWorkspace)
  ];
}

/**
 * Later turns re-send the lightweight top-level scope directories and plot
 * navigation because their ids may drift as proposals or UI changes land.
 */
export function buildLongFollowUpContextLines(
  longWorkspace: LongWorkspaceRuntimeContext
): string[] {
  return [
    "【本轮长篇工作区上下文】",
    `长篇作品: 《${longWorkspace.title}》`,
    longWorkspace.agentsMd?.trim()
      ? `【长篇上下文（AGENTS.md）】\n${longWorkspace.agentsMd.trim()}`
      : "",
    `【世界观分类入口（本轮发送时快照）】\n${renderLongWorldbuildingScopeDirectory(
      longWorkspace.navigation
    )}`,
    `【人物类型入口（本轮发送时快照）】\n${renderLongCharacterTypeDirectory(
      longWorkspace.navigation
    )}`,
    `【长篇结构导航（本轮发送时快照；条目正文与最新内容请通过工具读取）】\n${renderLongPlotNavigation(
      longWorkspace.navigation,
      longWorkspace.activeChapterCardId
    )}`,
    renderLongCurrentPosition(longWorkspace)
  ];
}
