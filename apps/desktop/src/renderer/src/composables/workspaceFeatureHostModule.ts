import type { MarketplaceSession } from "@deepwrite/contracts";
import type { WorkspaceFeatureModule } from "../components/WorkspaceFeatureModules.types";
import type {
  ActiveFeature,
  WorkspaceFeatureHostCoordinatorOptions
} from "./workspaceFeatureHostTypes";
import type { buildSettingsFeatureModule } from "./settingsFeatureModule";
import { selectableModelSettings } from "../utils/selectableModelSettings";

export function buildWorkspaceFeatureModule(
  feature: ActiveFeature,
  options: WorkspaceFeatureHostCoordinatorOptions,
  agentTeamNavigationEpoch: number,
  marketplaceSession: MarketplaceSession | null,
  buildSettingsModule?: typeof buildSettingsFeatureModule
): WorkspaceFeatureModule | null {
  const { settingsStore } = options;
  switch (feature) {
    case "settings":
      return buildSettingsModule?.(options) ?? null;
    case "directory":
      return {
        kind: "directory",
        path: settingsStore.workspaceDirectoryPath,
        loading: settingsStore.workspaceDirectoryLoading
      };
    case "device-sync":
      return {
        kind: "device-sync",
        prepareSync: () =>
          options.actions.prepareDeviceSync?.() ?? Promise.resolve(false),
        refreshSync: () => refreshDeviceSyncFeature(options)
      };
    case "mystery-workspace": {
      const bookId = options.view.activeMysteryBookId.value;
      const resolveConversation = options.actions.resolveConversation;
      if (!bookId || !resolveConversation) return null;
      return {
        kind: "mystery-workspace",
        bookId,
        catalogSnapshot: options.catalogSnapshot.value,
        resolveConversation,
        autoSaveEnabled: settingsStore.editorAutoSaveEnabled,
        defaultTextViewMode: settingsStore.generalSettings.defaultTextViewMode,
        paneLayout: settingsStore.generalSettings.workspacePaneLayout,
        runtimeAvailable: Boolean(options.api()),
        ...(options.actions.onMysteryBookRemoved
          ? { onBookRemoved: options.actions.onMysteryBookRemoved }
          : {})
      };
    }
    case "conversation":
    case "long-workspace":
      return null;
    default:
      return buildSidebarModule(
        feature,
        options,
        agentTeamNavigationEpoch,
        marketplaceSession
      );
  }
}

export function buildSidebarModule(
  feature: Exclude<
    ActiveFeature,
    | "settings"
    | "directory"
    | "device-sync"
    | "mystery-workspace"
    | "conversation"
    | "long-workspace"
  >,
  options: Pick<
    WorkspaceFeatureHostCoordinatorOptions,
    "settingsStore" | "features" | "api" | "catalogSnapshot"
  >,
  agentTeamNavigationEpoch: number,
  marketplaceSession: MarketplaceSession | null
): WorkspaceFeatureModule {
  const { settingsStore } = options;
  const modelSelectionSettings = settingsStore.modelSettings
    ? selectableModelSettings(settingsStore.modelSettings)
    : null;
  switch (feature) {
    case "agent-team":
      return {
        kind: "agent-team",
        navigationEpoch: agentTeamNavigationEpoch,
        catalog: settingsStore.agentTeamCatalog,
        models: modelSelectionSettings?.models ?? [],
        skills: options.catalogSnapshot.value?.skills ?? [],
        preferredModelId: modelSelectionSettings?.defaultModelId ?? null,
        loading: settingsStore.agentTeamLoading,
        saving: settingsStore.agentTeamSaving,
        installing: settingsStore.agentTeamInstalling,
        loadError: settingsStore.agentTeamLoadError,
        runtimeAvailable: Boolean(options.api()),
        authoring: options.features.subagentAuthoring.controller.value
      };
    case "revision-analysis":
      return {
        kind: "revision-analysis",
        controller: options.features.revisionAnalysis.controller.value ?? null,
        models: modelSelectionSettings?.models ?? [],
        catalogSnapshot: options.catalogSnapshot.value
      };
    case "short-book-analysis":
      return {
        kind: "short-book-analysis",
        controller: options.features.shortBookAnalysis.controller.value,
        models: settingsStore.modelSettings?.models ?? [],
        catalogSnapshot: options.catalogSnapshot.value
      };
    case "long-book-analysis":
      return {
        kind: "long-book-analysis",
        controller: options.features.longBookAnalysis.controller.value,
        models: settingsStore.modelSettings?.models ?? [],
        catalogSnapshot: options.catalogSnapshot.value
      };
    case "long-book-decomposition":
      return {
        kind: "long-book-decomposition",
        controller:
          options.features.longBookDecomposition?.controller.value ?? null,
        models: modelSelectionSettings?.models ?? [],
        catalogSnapshot: options.catalogSnapshot.value
      };
    case "style-comparison":
    case "long-material-pack":
    case "book-identity":
      return {
        kind: feature,
        models: modelSelectionSettings?.models ?? [],
        preferredModelId: modelSelectionSettings?.defaultModelId ?? null
      };
    case "marketplace":
      return {
        kind: "marketplace",
        catalog: settingsStore.agentTeamCatalog,
        catalogSnapshot: options.catalogSnapshot.value,
        session: marketplaceSession
      };
    case "agent-team-marketplace":
      return {
        kind: "agent-team-marketplace",
        catalogSnapshot: options.catalogSnapshot.value,
        catalog: settingsStore.agentTeamCatalog,
        session: marketplaceSession
      };
    case "cloud-backup":
      return { kind: "cloud-backup" };
    case "rank-radar":
      return { kind: "rank-radar" };
    case "zhuque-detection":
      return { kind: "zhuque-detection" };
    case "dw-preset-workbench":
      return {
        kind: "dw-preset-workbench",
        models: modelSelectionSettings?.models ?? [],
        defaultModelId: modelSelectionSettings?.defaultModelId ?? null
      };
  }
}

async function refreshDeviceSyncFeature(
  options: WorkspaceFeatureHostCoordinatorOptions
): Promise<void> {
  await options.loaders.loadCatalogSnapshot();
  await options.loaders.loadSyncLongBooks?.();
  options.settingsStore.invalidate("agentTeams");
  await options.loaders.loadAgentTeamSettings();
  const id = options.view.activeLongBookId.value;
  if (id) await options.loaders.refreshSyncLongBook?.(id);
}
