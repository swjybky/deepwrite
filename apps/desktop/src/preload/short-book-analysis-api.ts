import type { ShortBookAnalysisApi } from "@deepwrite/contracts";
import { callCommand } from "./command";

export const shortBookAnalysisApi: ShortBookAnalysisApi = {
  chooseSources: () => callCommand("shortBookAnalysis.chooseSources"),
  addText: (input) => callCommand("shortBookAnalysis.addText", input),
  sources: {
    list: () => callCommand("shortBookAnalysis.listSources"),
    load: (sourceId) =>
      callCommand("shortBookAnalysis.loadSource", { sourceId }),
    delete: (sourceId) =>
      callCommand("shortBookAnalysis.deleteSource", { sourceId })
  }
};
