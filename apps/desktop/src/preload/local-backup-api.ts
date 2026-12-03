import type { LocalBackupApi } from "@deepwrite/contracts";
import { callCommand, callVoidCommand } from "./command";

/** Renderer -> Main bridge for local cross-computer backup and migration. */
export const localBackup: LocalBackupApi = {
  getInventory: () =>
    callCommand("localBackup.getInventory", {}, undefined, "cmd_local_backup"),
  exportPackage: (input) =>
    callCommand(
      "localBackup.exportPackage",
      input,
      undefined,
      "cmd_local_backup"
    ),
  cancelExport: () =>
    callCommand("localBackup.cancelExport", {}, undefined, "cmd_local_backup"),
  openExportFolder: (filePath) =>
    callVoidCommand(
      "localBackup.openExportFolder",
      { filePath },
      undefined,
      "cmd_local_backup"
    ),
  chooseImportPackage: () =>
    callCommand(
      "localBackup.chooseImportPackage",
      {},
      undefined,
      "cmd_local_backup"
    ),
  applyImport: (input) =>
    callCommand(
      "localBackup.applyImport",
      input,
      undefined,
      "cmd_local_backup"
    ),
  discardImportPreview: (previewId) =>
    callVoidCommand(
      "localBackup.discardImportPreview",
      { previewId },
      undefined,
      "cmd_local_backup"
    ),
  setTestDialogPaths: (input) =>
    callVoidCommand(
      "localBackup.setTestDialogPaths",
      input,
      undefined,
      "cmd_local_backup"
    )
};
