import type {
  CatalogSnapshot,
  DeepWriteApi,
  MarketplaceSession
} from "@deepwrite/contracts";
import type { ComputedRef, Ref } from "vue";
import type { WorkspaceFeatureModule } from "../components/WorkspaceFeatureModules.types";
import type { AppView, WorkspaceMainView } from "../stores/layoutStore";
import type { useSettingsStore } from "../stores/settingsStore";
import type { DialogMode } from "../types/workspace";
import type {
  LazyLongBookAnalysisController,
  LazySubagentAuthoringController
} from "./useLazyFeatureControllers";

export type ActiveFeature =
  WorkspaceMainView | "settings" | "long-workspace" | "mystery-workspace";

export interface WorkspaceFeatureHostNotifications {
  error(message: string): void;
  success(message: string): void;
}

export interface WorkspaceFeatureHostApi {
  marketplace: Pick<DeepWriteApi["marketplace"], "session">;
  storageSettings?: Pick<
    NonNullable<DeepWriteApi["storageSettings"]>,
    "resetWorkspaceDirectory"
  >;
  workspaceDirectory: Pick<
    DeepWriteApi["workspaceDirectory"],
    "choose" | "list"
  >;
}

export interface WorkspaceFeatureHostCoordinatorOptions {
  api(): WorkspaceFeatureHostApi | undefined;
  view: {
    current: Ref<AppView>;
    settingsInitialCategory: Ref<string>;
    workspaceMain: Ref<WorkspaceMainView>;
    activeLongBookId: Readonly<Ref<string | null>>;
    activeMysteryBookId: Readonly<Ref<string | null>>;
  };
  settingsStore: ReturnType<typeof useSettingsStore>;
  catalogSnapshot: Readonly<Ref<CatalogSnapshot | null>>;
  features: {
    longBookDecomposition?: ReturnType<
      typeof import("./useLazyLongBookDecomposition").useLazyLongBookDecomposition
    >;
    revisionAnalysis: {
      controller: ReturnType<
        typeof import("./useLazyRevisionAnalysis").useLazyRevisionAnalysis
      >["controller"];
      ensureLoaded(): Promise<unknown>;
    };
    shortBookAnalysis: {
      controller: import("./useLazyShortBookAnalysis").LazyShortBookAnalysisController["controller"];
      ensureLoaded(): Promise<unknown>;
    };
    longBookAnalysis: {
      controller: LazyLongBookAnalysisController["controller"];
      ensureLoaded(): Promise<unknown>;
    };
    subagentAuthoring: {
      controller: LazySubagentAuthoringController["controller"];
      ensureLoaded(): Promise<unknown>;
    };
  };
  actions: {
    prepareDeviceSync?(): Promise<boolean>;
    saveActiveEditorBeforeLeaving(): Promise<boolean>;
    newShortConversation(): void;
    newLongConversation(): void;
    newMysteryConversation?(): void;
    resolveConversation?: (
      key: string,
      scope: string
    ) => import("./useAgentConversation").AgentConversationController;
    onMysteryBookRemoved?: () => void;
  };
  loaders: {
    loadSyncLongBooks?(): Promise<unknown>;
    refreshSyncLongBook?(id: string): Promise<unknown>;
    loadModelSettings(): Promise<unknown>;
    loadSiteOfficialModels(): Promise<unknown>;
    loadShortAndScriptAgentSettings(): Promise<unknown>;
    ensureLongAgentSettingsLoaded(): Promise<unknown>;
    loadWorkspaceAgentSettings(): Promise<unknown>;
    loadAgentTeamSettings(): Promise<unknown>;
    loadLibraryAgentSettings(): Promise<unknown>;
    loadCatalogSnapshot(): Promise<unknown>;
  };
  notifications: WorkspaceFeatureHostNotifications;
}

export interface WorkspaceFeatureHostCoordinator {
  isLongWorkspaceActive: ComputedRef<boolean>;
  isMysteryWorkspaceActive: ComputedRef<boolean>;
  activeFeature: ComputedRef<ActiveFeature>;
  workspaceFeatureModule: ComputedRef<WorkspaceFeatureModule | null>;
  marketplaceDisplayName: Ref<string | undefined>;
  marketplaceSignedIn: ComputedRef<boolean>;
  showConversation(): void;
  newConversation(): void;
  openWorkspaceDialog(mode: DialogMode): Promise<void>;
  /** Opens 长篇转素材库 with this long book already chosen. */
  openMaterialPack(bookId: string): Promise<void>;
  openSettings(category?: string): Promise<void>;
  openOfficialModelsSettings(): void;
  openAgentTeams(): Promise<void>;
  openMarketplace(): Promise<void>;
  openAgentTeamMarketplace(): Promise<void>;
  openDeviceSync(): Promise<void>;
  openCloudBackup(): Promise<void>;
  openRankRadar(): Promise<void>;
  openZhuqueDetection(): Promise<void>;
  openDwPresetWorkbench(): Promise<void>;
  loadWorkspaceDirectory(): Promise<void>;
  chooseWorkspaceDirectory(): Promise<void>;
  resetWorkspaceDirectory(): Promise<void>;
  closeSettings(): void;
  applyMarketplaceSession(session: MarketplaceSession): void;
  /** An explicit sign-out also leaves pages that only work while signed in. */
  signedOutOfMarketplace(session: MarketplaceSession): void;
  loadMarketplaceSession(): Promise<void>;
  ensureActiveFeatureDependencies(feature: ActiveFeature): Promise<void>;
  dispose(): void;
}
