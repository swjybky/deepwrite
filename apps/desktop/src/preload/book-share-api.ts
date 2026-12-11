import type { BookShareApi } from "@deepwrite/contracts";
import { callCommand, callVoidCommand } from "./command";

/** Renderer -> Main bridge for single-book migration & sharing archives. */
export const bookShare: BookShareApi = {
  inspectExport: (input) =>
    callCommand("bookShare.inspectExport", input, undefined, "cmd_book_share"),
  export: (input) =>
    callCommand("bookShare.export", input, undefined, "cmd_book_share"),
  openExportFolder: (filePath) =>
    callVoidCommand(
      "bookShare.openExportFolder",
      { filePath },
      undefined,
      "cmd_book_share"
    ),
  chooseImportPackage: () =>
    callCommand(
      "bookShare.chooseImportPackage",
      {},
      undefined,
      "cmd_book_share"
    ),
  applyImport: (input) =>
    callCommand("bookShare.applyImport", input, undefined, "cmd_book_share"),
  discardImportPreview: (previewId) =>
    callVoidCommand(
      "bookShare.discardImportPreview",
      { previewId },
      undefined,
      "cmd_book_share"
    ),
  setTestDialogPaths: (input) =>
    callVoidCommand(
      "bookShare.setTestDialogPaths",
      input,
      undefined,
      "cmd_book_share"
    )
};
