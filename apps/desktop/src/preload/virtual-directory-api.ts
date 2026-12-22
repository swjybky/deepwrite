import type { VirtualDirectoryApi } from "@deepwrite/contracts";
import { callCommand } from "./command";
export const virtualDirectory: VirtualDirectoryApi = {
  overview: () => callCommand("virtualDirectory.overview"),
  setEnabled: (enabled) =>
    callCommand("virtualDirectory.setEnabled", { enabled }),
  setRootPath: (rootPath) =>
    callCommand("virtualDirectory.setRootPath", { rootPath }),
  chooseRootPath: () => callCommand("virtualDirectory.chooseRootPath"),
  resetRootPath: () => callCommand("virtualDirectory.resetRootPath"),
  setIncludeGlobalLibrary: (enabled) =>
    callCommand("virtualDirectory.setIncludeGlobalLibrary", { enabled }),
  addBooks: (bookIds) => callCommand("virtualDirectory.addBooks", { bookIds }),
  setBookEnabled: (bookId, enabled) =>
    callCommand("virtualDirectory.setBookEnabled", { bookId, enabled }),
  removeBook: (bookId) =>
    callCommand("virtualDirectory.removeBook", { bookId }),
  syncBook: (bookId) => callCommand("virtualDirectory.syncBook", { bookId }),
  openRootFolder: () => callCommand("virtualDirectory.openRootFolder"),
  openBookFolder: (bookId) =>
    callCommand("virtualDirectory.openBookFolder", { bookId }),
  previewBook: (bookId) =>
    callCommand("virtualDirectory.previewBook", { bookId }),
  resolveConflict: (bookId, conflictId, resolution) =>
    callCommand("virtualDirectory.resolveConflict", {
      bookId,
      conflictId,
      resolution
    }),
  resolveConflicts: (bookId, resolution, conflictIds) =>
    callCommand("virtualDirectory.resolveConflicts", {
      bookId,
      resolution,
      ...(conflictIds?.length ? { conflictIds } : {})
    }),
  resumeBookSync: (bookId) =>
    callCommand("virtualDirectory.resumeBookSync", { bookId })
};
