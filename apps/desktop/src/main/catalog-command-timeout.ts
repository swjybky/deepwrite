import type { CommandEnvelope } from "@deepwrite/contracts";

export const CATALOG_INTERACTIVE_COMMAND_TIMEOUT_MS = 60_000;

const CATALOG_INTERACTIVE_WRITE_COMMANDS = new Set<CommandEnvelope["type"]>([
  "catalog.saveDocument",
  "catalog.saveDraftRecovery",
  "long.writeDocument",
  "long.writeAgentsMd",
  "long.writeChapter",
  "versions.restore",
  "workGraphs.create",
  "workGraphs.save",
  "workGraphs.applyPatch",
  "workGraphs.discardPendingPatch",
  "workGraphs.rename",
  "workGraphs.reorder",
  "workGraphs.delete",
  "workGraphs.clearSuppressedKeys",
  "workGraphs.updateSettings",
  "workGraphs.restoreHistory",
  "workGraphs.clearAll",
  "workGraphs.triggerAutoUpdate",
  "catalog.writeWritingContext",
  "catalog.updateLibrary",
  "catalog.saveLibraryEntry",
  "catalog.createLibraryEntry",
  "catalog.mutatePlotStructure",
  "catalog.mutateCharacterStructure",
  "catalog.mutateWeMediaStages",
  "catalog.mutateAcademicFramework",
  "catalog.createAcademicReferenceCard",
  "catalog.updateAcademicReferenceCard",
  "catalog.deleteAcademicReferenceCard",
  "catalog.mutateAcademicManuscript",
  "catalog.createDraftSection",
  "catalog.createDraftSections",
  "catalog.deleteDraftSection",
  "catalog.moveDraftSection"
]);

const CATALOG_INTERACTIVE_READ_COMMANDS = new Set<CommandEnvelope["type"]>([
  "catalog.snapshot",
  "catalog.loadDraftRecovery",
  "long.readDocument",
  "long.readAgentsMd",
  "long.getWorkspaceIndex",
  "versions.list",
  "versions.read",
  "workGraphs.list",
  "workGraphs.read",
  "workGraphs.listHistory",
  "catalog.index",
  "catalog.readDocument",
  "catalog.readWritingContext"
]);

type CatalogCommand = CommandEnvelope["type"] | CommandEnvelope;

function commandType(command: CatalogCommand): CommandEnvelope["type"] {
  return typeof command === "string" ? command : command.type;
}

/** Volume outlines and plot point summaries are edits, not bulk structure changes. */
function isLongSummaryEdit(command: CatalogCommand): boolean {
  if (
    typeof command === "string" ||
    (command.type !== "long.applyOperations" &&
      command.type !== "long.previewOperations")
  )
    return false;
  const { operations, documentWrites } = command.payload.batch;
  const operation = operations[0];
  return (
    operations.length === 1 &&
    documentWrites.length === 0 &&
    (operation?.type === "volume.update" || operation?.type === "arc.update") &&
    Object.keys(operation.patch).length === 1 &&
    typeof operation.patch.summary === "string"
  );
}

function isInteractiveWrite(command: CatalogCommand): boolean {
  return (
    CATALOG_INTERACTIVE_WRITE_COMMANDS.has(commandType(command)) ||
    (commandType(command) === "long.applyOperations" &&
      isLongSummaryEdit(command))
  );
}

/**
 * Bound catalog calls that sit directly on the editor startup/read/approval
 * path. Approval writes must return control to the renderer queue even when
 * the Core utility or the project disk stops responding.
 *
 * Other catalog operations keep their existing unlimited timeout because
 * project import, duplication, and deletion can legitimately take longer on
 * large external folders.
 */
export function catalogCommandTimeoutMs(command: CatalogCommand): number {
  return isInteractiveWrite(command) ||
    CATALOG_INTERACTIVE_READ_COMMANDS.has(commandType(command)) ||
    isLongSummaryEdit(command)
    ? CATALOG_INTERACTIVE_COMMAND_TIMEOUT_MS
    : 0;
}

export function catalogCommandTimeoutMessage(command: CatalogCommand): string {
  const seconds = CATALOG_INTERACTIVE_COMMAND_TIMEOUT_MS / 1_000;
  if (commandType(command).startsWith("workGraphs."))
    return `图谱操作超过 ${seconds} 秒仍未完成，请检查作品目录并重新加载。`;
  return isInteractiveWrite(command)
    ? `保存本地 Markdown 超过 ${seconds} 秒仍未完成。保存结果尚未确认，请检查文件后重试。`
    : `读取本地目录超过 ${seconds} 秒仍未完成，请检查项目所在磁盘后重试。`;
}
