import type { DwReferenceTarget } from "../subagent-types";
import { currentWritingWorkspaceNavigation } from "../writing-workspace-directory";
import type {
  ShortWorkspaceToolSharedState,
  WritingWorkspaceSnapshot
} from "./shared";

export function writingReferenceTargets(
  workspace: WritingWorkspaceSnapshot,
  state: ShortWorkspaceToolSharedState
): DwReferenceTarget[] {
  const current = currentWritingWorkspaceNavigation(workspace, state);
  const overview = current.stages.find(
    (stage) => stage.stageId === "character_design"
  );
  return [
    ...(overview?.title
      ? [
          {
            title: overview.title,
            locator: "character_overview/character_design"
          }
        ]
      : []),
    ...(current.characterStructure.format === "list"
      ? current.characterStructure.items.map((item) => ({
          title: item.title,
          locator: `character/${item.id}`
        }))
      : []),
    ...current.plotStages.map((stage) => ({
      title: stage.title,
      locator: `plot_stage/${stage.id}`
    })),
    ...current.expertDraft.sections.map((section) => ({
      title: section.title,
      locator: `draft_section/${section.id}/body`
    }))
  ];
}
