import type { WebSearchApi } from "@deepwrite/contracts";
import { callCommand } from "./command";

export const webSearch: WebSearchApi = {
  getSettings: () => callCommand("webSearch.getSettings"),
  saveSettings: (input) => callCommand("webSearch.saveSettings", input),
  setEnabled: (input) => callCommand("webSearch.setEnabled", input),
  test: (input) => callCommand("webSearch.test", input),
  listKeyImportCandidates: (input) =>
    callCommand("webSearch.listKeyImportCandidates", input),
  importKey: (input) => callCommand("webSearch.importKey", input)
};
