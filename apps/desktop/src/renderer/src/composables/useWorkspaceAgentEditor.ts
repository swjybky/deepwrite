import type {
  AcademicAgentSettings,
  LongAgentSettings,
  MysteryAgentSettings,
  WeMediaAgentSettings,
  WorkspaceAgentSettings
} from "@deepwrite/contracts";
import { deepwriteApi } from "../api/deepwrite";
import { useSettingsStore } from "../stores/settingsStore";
import {
  agentPromptChanges,
  shortAgentChanges
} from "../utils/agentSettingsBaseline";

export type WritingSettings =
  | WorkspaceAgentSettings
  | LongAgentSettings
  | WeMediaAgentSettings
  | AcademicAgentSettings
  | MysteryAgentSettings;

export function useWorkspaceAgentEditor() {
  const store = useSettingsStore();

  async function load(type: WritingSettings["workspaceType"]) {
    const api = deepwriteApi();
    if (!api) return;
    switch (type) {
      case "short":
      case "script":
        return store.workspaceAgentsLoaded
          ? store.workspaceAgentSettings.find(
              (item) => item.workspaceType === type
            )
          : api.workspaceAgents.list(type);
      case "long":
        return store.ensureLongAgentsLoaded(() => api.longAgents.list());
      case "wemedia":
        return store.ensureWeMediaAgentsLoaded(() => api.wemediaAgents.list());
      case "academic":
        return store.ensureAcademicAgentsLoaded(() =>
          api.academicAgents.list()
        );
      case "mystery":
        return api.mystery?.listAgents();
    }
  }

  function publishWorkspace(saved: WorkspaceAgentSettings) {
    const next = [
      ...store.workspaceAgentSettings.filter(
        (item) => item.workspaceType !== saved.workspaceType
      ),
      saved
    ];
    if (store.workspaceAgentsLoaded) store.markLoaded("workspaceAgents", next);
    else store.workspaceAgentSettings = next;
    return saved;
  }

  async function savePrompt(settings: WritingSettings, prompt: string) {
    const api = deepwriteApi();
    if (!api) return;
    switch (settings.workspaceType) {
      case "short":
        return publishWorkspace(
          await api.workspaceAgents.save(
            shortAgentChanges(settings, { systemPrompt: prompt })
          )
        );
      case "script":
        return publishWorkspace(
          await api.workspaceAgents.save({
            workspaceType: "script",
            ...agentPromptChanges(settings.agents, prompt)
          })
        );
      case "long": {
        const saved = await api.longAgents.save({
          workspaceType: "long",
          ...agentPromptChanges(settings.agents, prompt)
        });
        store.markLoaded("longAgents", saved);
        return saved;
      }
      case "wemedia": {
        const saved = await api.wemediaAgents.save({
          workspaceType: "wemedia",
          ...agentPromptChanges(settings.agents, prompt)
        });
        store.markLoaded("wemediaAgents", saved);
        return saved;
      }
      case "academic": {
        const saved = await api.academicAgents.save({
          workspaceType: "academic",
          ...agentPromptChanges(settings.agents, prompt)
        });
        store.markLoaded("academicAgents", saved);
        return saved;
      }
      case "mystery":
        return api.mystery?.saveAgents({
          workspaceType: "mystery",
          ...agentPromptChanges(settings.agents, prompt)
        });
    }
  }

  async function saveStageDefaults(
    settings: Extract<WritingSettings, { workspaceType: "short" }>,
    defaultPlotStageIds: string[]
  ) {
    const api = deepwriteApi();
    if (!api) return;
    return publishWorkspace(
      await api.workspaceAgents.save(
        shortAgentChanges(settings, { defaultPlotStageIds })
      )
    );
  }
  return { load, savePrompt, saveStageDefaults };
}
