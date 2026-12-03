import type { LibraryPackageApi } from "@deepwrite/contracts";
import { callCommand, callVoidCommand } from "./command";

/** 素材包/技能包: main validates requests and responses on the IPC boundary. */
export const libraryPackage: LibraryPackageApi = {
  exportPackage: (input) =>
    callCommand(
      "catalog.exportLibraryPackage",
      input,
      undefined,
      "cmd_library_package"
    ),
  chooseSource: (input) =>
    callCommand(
      "catalog.chooseLibraryPackageSource",
      input,
      undefined,
      "cmd_library_package"
    ),
  importPackage: (input) =>
    callCommand(
      "catalog.importLibraryPackage",
      input,
      undefined,
      "cmd_library_package"
    ),
  discardPreview: (input) =>
    callVoidCommand(
      "catalog.discardLibraryPackagePreview",
      input,
      undefined,
      "cmd_library_package"
    )
};
