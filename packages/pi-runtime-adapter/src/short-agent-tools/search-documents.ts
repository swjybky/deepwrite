import type { SearchableDocument } from "../whole-work-search";
import type { ShortWorkspaceToolSharedState } from "./shared";

/** The current directory in reading order, after pending changes are replayed. */
export function shortSearchDocuments(
  state: ShortWorkspaceToolSharedState,
  overviewTitle: string
): SearchableDocument[] {
  // A directory refresh leaves saved text "unloaded"; only a pending change
  // gives a document its own revision.
  const pending = (file: { content: string; revision: string }) =>
    file.revision === "unloaded" ? undefined : file.content;
  const stage = (id: string) =>
    pending({
      content: state.stageBodies.get(id) ?? "",
      revision: state.stageRevisions.get(id) ?? "unloaded"
    });
  return [
    {
      documentId: "character_design",
      kind: "character_overview",
      id: "character_design",
      title: overviewTitle,
      pendingContent: stage("character_design")
    },
    ...state.characterItemOrder.flatMap((id): SearchableDocument[] => {
      const item = state.characterItems.get(id);
      return item
        ? [
            {
              documentId: id,
              kind: "character",
              id,
              title: item.title,
              pendingContent: pending(item)
            }
          ]
        : [];
    }),
    ...state.plotStageOrder.map((id) => ({
      documentId: id,
      kind: "plot_stage",
      id,
      title: state.plotStages.get(id)?.title ?? id,
      pendingContent: stage(id)
    })),
    ...state.expertSectionOrder.flatMap((id): SearchableDocument[] => {
      const section = state.expertSections.get(id);
      return section
        ? (["body", "state"] as const).map((document) => {
            const file =
              document === "body" ? section.body : section.characterState;
            return {
              documentId: file.documentId,
              kind: "draft_section",
              id,
              document,
              title: section.title,
              pendingContent: pending(file)
            };
          })
        : [];
    })
  ];
}
