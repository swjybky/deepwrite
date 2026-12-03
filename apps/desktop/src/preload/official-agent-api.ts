import type { OfficialAgentApi } from "@deepwrite/contracts";
import { callCommand } from "./command";
import { desktopEvents } from "./desktop-events-api";

export const officialAgent: OfficialAgentApi = {
  getState: () => callCommand("officialAgent.getState"),
  saveConfig: (input) => callCommand("officialAgent.saveConfig", input),
  clearApiKey: () => callCommand("officialAgent.clearApiKey"),
  refresh: () => callCommand("officialAgent.refresh"),
  testConnection: () => callCommand("officialAgent.testConnection"),
  setModelEnabled: (modelId, enabled) =>
    callCommand("officialAgent.setModelEnabled", { modelId, enabled }),
  syncWork: (workId, target) => {
    const payload =
      target === "short" || target === "script" || target === undefined
        ? { workId, ...(target ? { workType: target } : {}) }
        : { workId, longAgentId: target };
    return callCommand("officialAgent.syncWork", payload);
  },
  mappingChanges: (workId) =>
    callCommand("officialAgent.mappingChanges", { workId }),
  applyMappingWriteback: (workId, entries) =>
    callCommand("officialAgent.applyMappingWriteback", { workId, entries }),
  onStateChanged: (listener) =>
    desktopEvents.events.subscribe((event) => {
      if (event.type === "officialAgent.stateChanged") listener(event.payload);
    }),
  onDirtyFilesUpdated: (listener) =>
    desktopEvents.events.subscribe((event) => {
      if (event.type === "officialAgent.dirtyFilesUpdated")
        listener(event.payload);
    })
};
