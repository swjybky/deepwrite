import type {
  LibraryManagementScope,
  WorkspaceRuntimeContext
} from "@deepwrite/contracts";

export function resolveWorkspaceManagementScope(
  workspace: WorkspaceRuntimeContext | undefined
): LibraryManagementScope | undefined {
  if (workspace?.longWorkspace) {
    return { bookType: "long", bookId: workspace.longWorkspace.bookId };
  }
  if (workspace?.wemediaWorkspace) {
    return { bookType: "wemedia", bookId: workspace.wemediaWorkspace.id };
  }
  if (workspace?.academicWorkspace) {
    return { bookType: "academic", bookId: workspace.academicWorkspace.id };
  }
  if (workspace?.mysteryWorkspace) {
    return { bookType: "mystery", bookId: workspace.mysteryWorkspace.bookId };
  }
  if (workspace?.scriptWorkspace) {
    return { bookType: "script", bookId: workspace.scriptWorkspace.id };
  }
  if (workspace?.shortWorkspace) {
    return { bookType: "short", bookId: workspace.shortWorkspace.id };
  }
  return undefined;
}
