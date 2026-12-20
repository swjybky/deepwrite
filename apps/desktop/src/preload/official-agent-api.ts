import type { OfficialAgentApi } from "@deepwrite/contracts";
import { callCommand } from "./command";
import { desktopEvents } from "./desktop-events-api";

export const officialAgent: OfficialAgentApi = {
  getState: () => callCommand("officialAgent.getState"),
  getOverview: () => callCommand("officialAgent.getOverview"),
  refresh: () => callCommand("officialAgent.refresh"),
  selectHost: (hostId) => callCommand("officialAgent.selectHost", { hostId }),
  transferQuota: (input) => callCommand("officialAgent.transferQuota", input),
  listTransfers: (input = {}) =>
    callCommand("officialAgent.listTransfers", input),
  listHostProjects: (hostId) =>
    callCommand("officialAgent.listHostProjects", { hostId }),
  deleteHostProject: (hostId, workId) =>
    callCommand("officialAgent.deleteHostProject", { hostId, workId }),
  testConnection: (hostId) =>
    callCommand("officialAgent.testConnection", hostId ? { hostId } : {}),
  setModelEnabled: (modelId, enabled) =>
    callCommand("officialAgent.setModelEnabled", { modelId, enabled }),
  syncWork: (workId, target) => {
    const payload =
      target === "short" ||
      target === "script" ||
      target === "wemedia" ||
      target === undefined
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
