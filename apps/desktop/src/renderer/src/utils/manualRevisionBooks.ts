import type { ManualRevisionBook } from "../composables/manualRevisionUiBridge";
import type { ResourceTreeNode } from "../types/workspace";

/** Null for tree nodes that are not a readable book. */
export function manualRevisionBookFromNode(
  node: ResourceTreeNode
): ManualRevisionBook | null {
  const bookId =
    node.catalogNodeType === "long-book"
      ? node.longBookId
      : node.catalogNodeType === "mystery-book"
        ? node.mysteryBookId
        : node.catalogNodeType === "book"
          ? node.id
          : undefined;
  if (!bookId || !node.workspaceType || node.unavailable || node.missing)
    return null;
  return {
    workspace: node.workspaceType,
    bookId,
    title: node.label,
    tag: node.badge ?? ""
  };
}
