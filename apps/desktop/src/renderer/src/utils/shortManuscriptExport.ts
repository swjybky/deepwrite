import type {
  BodyTextFormat,
  ExportShortManuscriptInput,
  Book,
  ShortManuscriptExportFormat
} from "@deepwrite/contracts";
import type { EditorDraftState, WorkspaceDocument } from "../types/workspace";

export type ShortManuscriptExportTarget =
  ShortManuscriptExportFormat | "clipboard";

/**
 * Builds the reader-visible short manuscript in persisted section order.
 * Character-state documents are deliberately excluded, and live editor drafts
 * win over the last catalog snapshot so an export never silently goes stale.
 */
export function createShortManuscriptExportInput(
  book: Book,
  documents: readonly WorkspaceDocument[],
  editorDrafts: Readonly<Record<string, EditorDraftState>>,
  format: ShortManuscriptExportFormat,
  bodyTextFormat?: BodyTextFormat
): ExportShortManuscriptInput {
  if (book.bookType === "wemedia") {
    const body = documents.find(
      (d) => d.workspaceId === book.id && d.catalogDocumentId === "body"
    );
    const content =
      (body ? editorDrafts[body.id]?.content : undefined) ??
      body?.content ??
      book.documents.find((d) => d.id === "body")!.content;
    return {
      book: { projectType: "wemedia", projectId: book.id },
      title: book.title,
      format,
      sections: [{ title: book.title, content }]
    };
  }
  const bodyDocuments = new Map(
    documents
      .filter(
        (document) =>
          document.workspaceId === book.id &&
          document.draftFileKind === "body" &&
          Boolean(document.catalogDocumentId)
      )
      .map((document) => [document.catalogDocumentId!, document] as const)
  );

  if (book.bookType === "academic") {
    throw new Error(
      "Academic manuscript export is not supported by short export."
    );
  }
  return {
    book: { projectType: book.bookType, projectId: book.id },
    title: book.title,
    format,
    ...(book.bookType === "short" && bodyTextFormat ? { bodyTextFormat } : {}),
    sections: book.draft.sections.map((section) => {
      const document = bodyDocuments.get(section.body.id);
      const live = document ? editorDrafts[document.id] : undefined;
      return {
        title: live?.title.trim() || document?.title.trim() || section.title,
        content: live?.content ?? document?.content ?? section.body.content
      };
    })
  };
}

/**
 * Produces the plain-text manuscript placed on the system clipboard.
 * It intentionally mirrors TXT export ordering without copying a BOM.
 */
export function createShortManuscriptClipboardText(
  input: ExportShortManuscriptInput
): string {
  if (input.book.projectType === "wemedia") return input.sections[0]!.content;
  const compact =
    input.book.projectType === "short" &&
    (input.bodyTextFormat === "flush-compact" ||
      input.bodyTextFormat === "indent-compact");
  const content = [
    `《${input.title}》`,
    ...input.sections.flatMap((section) => {
      const body = section.content.replace(/\r\n?/gu, "\n").trim();
      return compact
        ? [body ? `${section.title}\n${body}` : section.title]
        : [section.title, body];
    })
  ].join("\n\n");
  return `${content}\n`;
}
