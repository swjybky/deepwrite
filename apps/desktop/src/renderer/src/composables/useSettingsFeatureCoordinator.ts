import { formatError } from "../i18n/errors";
import { createScopedTranslator } from "../i18n";
import type {
  DeepWriteApi,
  LibraryAgentDomain,
  LibraryAgentSettingsInput
} from "@deepwrite/contracts";
import { useSettingsStore } from "../stores/settingsStore";
import { useAgentTeamCatalogCoordinator } from "./useAgentTeamCatalogCoordinator";
import {
  useModelSettingsCoordinator,
  type ModelSettingsNotifications
} from "./useModelSettingsCoordinator";

import { withLibraryAgentBaseline } from "../utils/agentSettingsBaseline";

const t = createScopedTranslator("workspace");

export type SettingsFeatureNotifications = ModelSettingsNotifications;

export interface SettingsFeatureCoordinatorContext {
  api(): DeepWriteApi | undefined;
  settingsStore: ReturnType<typeof useSettingsStore>;
  notifications: SettingsFeatureNotifications;
  onModelsLoaded: Parameters<
    typeof useModelSettingsCoordinator
  >[0]["onModelsLoaded"];
}

export function useSettingsFeatureCoordinator(
  context: SettingsFeatureCoordinatorContext
) {
  const { settingsStore, notifications: uiMessage } = context;
  const modelSettingsCoordinator = useModelSettingsCoordinator(context);
  const agentTeamCatalogCoordinator = useAgentTeamCatalogCoordinator(context);
  async function loadShortAndScriptAgentSettings(): Promise<void> {
    const api = context.api();
    if (!api) return;
    try {
      await settingsStore.ensureWorkspaceAgentsLoaded(() =>
        Promise.all([
          api.workspaceAgents.list("short"),
          api.workspaceAgents.list("script")
        ])
      );
    } catch (error: unknown) {
      uiMessage.error(
        formatError(
          error,
          t("settingsFeatureCoordinator.failedToLoadWorkspaceAgentSettings")
        )
      );
    }
  }

  async function loadLongAgentSettings(): Promise<boolean> {
    const api = context.api();
    if (!api) return false;
    try {
      await settingsStore.ensureLongAgentsLoaded(() => api.longAgents.list());
      return true;
    } catch (error: unknown) {
      uiMessage.error(
        formatError(
          error,
          t("settingsFeatureCoordinator.failedToLoadNovelAgentSettings")
        )
      );
      return false;
    }
  }

  async function ensureLongAgentSettingsLoaded(): Promise<boolean> {
    return settingsStore.longAgentLoaded || (await loadLongAgentSettings());
  }

  async function loadAcademicAgentSettings(): Promise<boolean> {
    const api = context.api();
    if (!api) return false;
    try {
      await settingsStore.ensureAcademicAgentsLoaded(() =>
        api.academicAgents.list()
      );
      return true;
    } catch (error: unknown) {
      uiMessage.error(
        formatError(
          error,
          t("settingsFeatureCoordinator.failedToLoadWorkspaceAgentSettings")
        )
      );
      return false;
    }
  }

  async function ensureAcademicAgentSettingsLoaded(): Promise<boolean> {
    return (
      settingsStore.academicAgentLoaded || (await loadAcademicAgentSettings())
    );
  }

  async function loadWeMediaAgentSettings() {
    const api = context.api();
    if (!api?.wemediaAgents) return false;
    try {
      await settingsStore.ensureWeMediaAgentsLoaded(() =>
        api.wemediaAgents.list()
      );
      return true;
    } catch (error) {
      uiMessage.error(
        formatError(
          error,
          t("settingsFeatureCoordinator.failedToLoadWorkspaceAgentSettings")
        )
      );
      return false;
    }
  }
  async function loadWorkspaceAgentSettings(): Promise<void> {
    await Promise.all([
      loadShortAndScriptAgentSettings(),
      loadLongAgentSettings(),
      loadWeMediaAgentSettings(),
      loadAcademicAgentSettings()
    ]);
  }

  async function loadLibraryAgentSettings(): Promise<void> {
    const api = context.api();
    if (!api) return;
    try {
      await settingsStore.ensureLibraryAgentsLoaded(() =>
        api.libraryAgents.list()
      );
    } catch (error: unknown) {
      uiMessage.error(
        formatError(
          error,
          t("settingsFeatureCoordinator.failedToLoadLibraryAgentSettings")
        )
      );
    }
  }

  async function saveLibraryAgentSettings(
    settings: LibraryAgentSettingsInput
  ): Promise<void> {
    const api = context.api();
    if (!api || settingsStore.libraryAgentSaving) return;
    settingsStore.libraryAgentSaving = true;
    try {
      const saved = await api.libraryAgents.save(
        withLibraryAgentBaseline(settings, settingsStore.libraryAgentSettings)
      );
      settingsStore.markLoaded("libraryAgents", saved);
      uiMessage.success(
        t(
          "settingsFeatureCoordinator.libraryAgentSettingsSavedChangesApplyToTheNext"
        )
      );
    } catch (error: unknown) {
      uiMessage.error(
        formatError(
          error,
          t("settingsFeatureCoordinator.failedToSaveLibraryAgentSettings")
        )
      );
    } finally {
      settingsStore.libraryAgentSaving = false;
    }
  }

  async function resetLibraryAgentSettings(
    domain: LibraryAgentDomain
  ): Promise<void> {
    const api = context.api();
    if (!api || settingsStore.libraryAgentSaving) return;
    settingsStore.libraryAgentSaving = true;
    try {
      const saved = await api.libraryAgents.reset(domain);
      settingsStore.markLoaded("libraryAgents", saved);
      uiMessage.success(
        t("settingsFeatureCoordinator.agentSettingsRestoredToDefaults", {
          value:
            domain === "skill"
              ? t("catalogWorkspace.skillLibrary")
              : t("catalogWorkspace.materialLibrary")
        })
      );
    } catch (error: unknown) {
      uiMessage.error(
        formatError(
          error,
          t("settingsFeatureCoordinator.failedToRestoreLibraryAgentDefaults")
        )
      );
    } finally {
      settingsStore.libraryAgentSaving = false;
    }
  }

  return {
    ...modelSettingsCoordinator,
    ...agentTeamCatalogCoordinator,
    loadShortAndScriptAgentSettings,
    loadLongAgentSettings,
    ensureLongAgentSettingsLoaded,
    loadAcademicAgentSettings,
    ensureAcademicAgentSettingsLoaded,
    loadWorkspaceAgentSettings,
    loadLibraryAgentSettings,
    saveLibraryAgentSettings,
    resetLibraryAgentSettings
  };
}
