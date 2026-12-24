import type { DocumentVersionTarget } from "./document-versions";
import { manualRevisionTargetKey } from "./manual-revision-primitives";
import type { ManualRevisionWorkspace } from "./manual-revisions";
import { mysteryDocumentTargetKey } from "./renderer-primitives";

/** Marks a record copied from another book: no document in this book owns it. */
const sharedTarget = /[:_]shared-mr_/u;

/** Title of the book a record was shared from, or null for the book's own. */
export function manualRevisionSourceTitle(record: {
  targetKey: string;
  documentTitle: string;
}): string | null {
  if (!sharedTarget.test(record.targetKey)) return null;
  return /^《(.+?)》/u.exec(record.documentTitle)?.[1] ?? null;
}

function sharedDocumentTarget(
  workspace: ManualRevisionWorkspace,
  bookId: string,
  recordId: string
): DocumentVersionTarget {
  const documentId = `shared-${recordId}`;
  if (workspace === "long")
    return { workspace, bookId, fileId: `file_${documentId}` };
  if (workspace === "mystery") {
    const target = { kind: "truth_doc", docId: documentId } as const;
    return {
      workspace,
      bookId,
      target,
      targetKey: mysteryDocumentTargetKey(target)
    };
  }
  return { workspace: "catalog", bookId, documentId };
}

/**
 * Rewrites a record's identity so it belongs to another book. The id stays, so
 * sharing the same record twice is recognised. The first source wins when a
 * shared record is passed on again.
 */
export function adoptManualRevisionRecord<
  T extends { id: string; targetKey: string; documentTitle: string }
>(
  record: T,
  book: { workspace: ManualRevisionWorkspace; bookId: string },
  sourceTitle: string
) {
  const target = sharedDocumentTarget(book.workspace, book.bookId, record.id);
  return {
    ...record,
    workspace: book.workspace,
    bookId: book.bookId,
    target,
    targetKey: manualRevisionTargetKey(target),
    documentTitle: sharedTarget.test(record.targetKey)
      ? record.documentTitle
      : `《${sourceTitle}》${record.documentTitle}`,
    analysisLinks: []
  };
}
