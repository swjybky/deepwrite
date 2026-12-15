import type { WeMediaBook } from "@deepwrite/contracts";
import type { ResourceTreeNode, WorkspaceDocument } from "../types/workspace";
import { wm, stageLabel } from "../i18n/weMedia";
export function createWeMediaBookProjection(
  book: WeMediaBook,
  documentId: (bookId: string, id: string) => string,
  contentState: (
    source: object
  ) => Pick<
    WorkspaceDocument,
    "catalogContentLoaded" | "catalogContentBytes" | "catalogContentStamp"
  >
) {
  const sources = new Map(book.documents.map((doc) => [doc.id, doc]));
  const documents = book.stages
    .filter((stage) => stage.enabled)
    .map((stage): WorkspaceDocument => {
      const source = sources.get(stage.id)!;
      return {
        id: documentId(book.id, stage.id),
        domain: "creation",
        workspaceType: "wemedia",
        workspaceId: book.id,
        workspaceTitle: book.title,
        workspaceCategories: [book.genre],
        stageId: stage.id,
        catalogDocumentId: stage.id,
        get title() {
          return stageLabel(stage);
        },
        get eyebrow() {
          return wm("label") + " · " + stageLabel(stage);
        },
        get path() {
          return [book.title, stageLabel(stage)];
        },
        format: stage.id === "body" ? "正文" : "设定",
        content: source.content,
        ...contentState(source),
        ...(book.projectRevision === undefined
          ? {}
          : { catalogProjectRevision: book.projectRevision })
      };
    });
  const node: ResourceTreeNode = {
    id: book.id,
    label: book.title,
    icon: "book",
    catalogNodeType: "book",
    workspaceType: "wemedia",
    get badge() {
      return wm("label");
    },
    ...(book.projectRevision === undefined
      ? {}
      : { projectRevision: book.projectRevision }),
    boundMaterialLibraryIdsByKind: book.linkedMaterialIdsByKind,
    boundSkillLibraryIdsByKind: book.linkedSkillIdsByKind,
    boundMaterialLibraryIds: [
      ...new Set(Object.values(book.linkedMaterialIdsByKind).flat())
    ],
    boundSkillLibraryIds: [
      ...new Set(Object.values(book.linkedSkillIdsByKind).flat())
    ],
    children: documents.map((doc) => ({
      id: doc.id,
      icon: "file",
      catalogNodeType: "document",
      workspaceType: "wemedia",
      get label() {
        return doc.title;
      }
    }))
  };
  return { node, documents };
}
