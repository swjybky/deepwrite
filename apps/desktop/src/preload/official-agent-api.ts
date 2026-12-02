import {
  AntigravityMappedWorkInputSchema,
  AntigravityPrepareWorkInputSchema,
  AntigravityWritebackInputSchema,
  AntigravityWritebackResultSchema,
  OfficialAgentConfigStateSchema,
  OfficialAgentMappingChangesResultSchema,
  OfficialAgentSaveConfigInputSchema,
  OfficialAgentSetModelEnabledInputSchema,
  OfficialAgentSyncWorkResultSchema,
  createEnvelope,
  type OfficialAgentApi
} from "@deepwrite/contracts";
import { desktopEvents } from "./desktop-events-api";
import { browserId, invokeCommand } from "./invoke";

export const officialAgent: OfficialAgentApi = {
  async getState() {
    const id = browserId("cmd_official_agent_state");
    return OfficialAgentConfigStateSchema.parse(
      await invokeCommand(createEnvelope("officialAgent.getState", {}, { id }))
    );
  },
  async saveConfig(input) {
    const id = browserId("cmd_official_agent_save_config");
    const payload = OfficialAgentSaveConfigInputSchema.parse(input);
    return OfficialAgentConfigStateSchema.parse(
      await invokeCommand(
        createEnvelope("officialAgent.saveConfig", payload, { id })
      )
    );
  },
  async clearApiKey() {
    const id = browserId("cmd_official_agent_clear_key");
    return OfficialAgentConfigStateSchema.parse(
      await invokeCommand(
        createEnvelope("officialAgent.clearApiKey", {}, { id })
      )
    );
  },
  async refresh() {
    const id = browserId("cmd_official_agent_refresh");
    return OfficialAgentConfigStateSchema.parse(
      await invokeCommand(createEnvelope("officialAgent.refresh", {}, { id }))
    );
  },
  async testConnection() {
    const id = browserId("cmd_official_agent_test_connection");
    return OfficialAgentConfigStateSchema.parse(
      await invokeCommand(
        createEnvelope("officialAgent.testConnection", {}, { id })
      )
    );
  },
  async setModelEnabled(modelId, enabled) {
    const id = browserId("cmd_official_agent_set_model_enabled");
    const payload = OfficialAgentSetModelEnabledInputSchema.parse({
      modelId,
      enabled
    });
    return OfficialAgentConfigStateSchema.parse(
      await invokeCommand(
        createEnvelope("officialAgent.setModelEnabled", payload, { id })
      )
    );
  },
  async syncWork(workId, target) {
    const id = browserId("cmd_official_agent_sync_work");
    const payload = AntigravityPrepareWorkInputSchema.parse(
      target === "short" || target === "script" || target === undefined
        ? { workId, ...(target ? { workType: target } : {}) }
        : { workId, longAgentId: target }
    );
    return OfficialAgentSyncWorkResultSchema.parse(
      await invokeCommand(
        createEnvelope("officialAgent.syncWork", payload, { id })
      )
    );
  },
  async mappingChanges(workId) {
    const id = browserId("cmd_official_agent_mapping_changes");
    const payload = AntigravityMappedWorkInputSchema.parse({ workId });
    return OfficialAgentMappingChangesResultSchema.parse(
      await invokeCommand(
        createEnvelope("officialAgent.mappingChanges", payload, { id })
      )
    );
  },
  async applyMappingWriteback(workId, entries) {
    const id = browserId("cmd_official_agent_mapping_writeback");
    const payload = AntigravityWritebackInputSchema.parse({ workId, entries });
    return AntigravityWritebackResultSchema.parse(
      await invokeCommand(
        createEnvelope("officialAgent.applyMappingWriteback", payload, { id })
      )
    );
  },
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
