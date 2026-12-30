import { TrustedWindowRegistry } from "./trusted-window-registry";
import { DetachedWindowManager } from "./detached-window-manager";
import { createDetachedIpc } from "./detached-window-ipc";
import {
  workspaceResourceParent,
  workspaceGroupParent
} from "./ipc/workspace-paths";
import { VirtualDirectoryService } from "../extras/virtual-directory/service";
import { installationDirectory } from "./installation-directory-guard";
import {
  handleVirtualDirectoryCommand,
  isVirtualDirectoryCommand
} from "./ipc/virtual-directory-commands";
import { handleManualRevisionCommands } from "./ipc/manual-revision-commands";
import { createManualRevisionWatcher } from "./manual-revision-watcher";
import { ExternalControlLocateProjectResultSchema } from "@deepwrite/contracts/external-control";
import { handleWorkGraphCommands } from "./ipc/work-graph-commands";
import {
  installBookImageProtocolHandler,
  registerBookImageScheme
} from "./book-images/protocol";
import {
  importBookImageBuffers,
  pickBookImages,
  BookImageError
} from "./book-images/pick";
import { createBookImageExportLoader } from "./book-images/export-assets";
import { createSubagentCallJournal } from "./subagent-call-journal";
import {
  activeRunResourceIds,
  hasActiveResourceRun
} from "./active-resource-runs";
import {
  filterVersionOrigin,
  handleDocumentVersionCommands
} from "./ipc/document-version-commands";
import {
  type LocalAgentProvider,
  WeMediaAgentSettingsSchema,
  AcademicAgentSettingsSchema,
  WeMediaBookSchema,
  WeMediaWorkspaceSnapshotSchema,
  AcademicBookSchema,
  AntigravityWritebackResultSchema,
  CreateAcademicReferenceCardResultSchema,
  DeleteAcademicReferenceCardResultSchema,
  LibraryOrganizationSchema,
  CreateUnboundEntryResultSchema,
  LibraryStructurePlanSchema,
  LibraryStructureResultSchema,
  MutateAcademicManuscriptResultSchema,
  UpdateAcademicReferenceCardResultSchema,
  isDeepWriteSiteOfficialModel,
  isNonLongExternalAgentWorkType,
  stripModelCallSnapshot
} from "@deepwrite/contracts";
import { nativeMessages, nativeText, setNativeLanguage } from "./native-i18n";
import { handleSessionCommands } from "./ipc/session-commands";
import { fetchAntigravity } from "./antigravity";
import { PiSetupError } from "./local-pi-setup";
import { LocalAgentSetup } from "./local-agent-setup";
import { mappedWorkBusy } from "./ipc/conversation-operation-guard";
import { AntigravitySetup } from "./antigravity-setup";
import { handleAntigravitySetupCommand } from "./ipc/antigravity-commands";
import { OfficialAgentSessionTokenCache } from "./deepwrite-site-agent-api";
import { OfficialAgentStore } from "./official-agent-store";
import { resolveOfficialAgentProxy } from "./official-agent-proxy";
import {
  createOfficialAgentDebouncedSync,
  clearOfficialAgentAccount,
  handleOfficialAgentCommands,
  refreshOfficialAgentOverview,
  rejectedOfficialAgentCommand,
  resolveOfficialAgentSessionTicket,
  resolveSiteModelSession,
  syncOfficialAgentWork
} from "./ipc/official-agent-commands";
import { handleBookTemplateCommands } from "./ipc/book-template-commands";
import { handleCatalogProjectCommands } from "./ipc/catalog-project-commands";
import { handleMysteryCommands } from "./ipc/mystery-commands";
import type { ExtrasAgentService } from "../extras/agents";
import { isDecompositionFauxSmokeModel } from "./smoke-decomposition-model";
import { isBookIdentityFauxSmokeModel } from "./smoke-book-identity-model";
import {
  createDesktopServices,
  refreshDesktopServices
} from "./desktop-services";
import { createDesktopStartup } from "./desktop-startup";
import { applyDevelopmentProfile } from "./development-profile";
import {
  resolveConfigurationProfile,
  prepareConfigurationEncryption
} from "./configuration-profile";
import { BookTemplateStore } from "./book-template-store";
import { configureLinuxSecretStorage } from "./linux-secret-storage";
import {
  acquireStorageInstanceLock,
  initializeStorageLocation,
  recordStorageBootstrapOwner
} from "./storage-bootstrap";
import { createStorageSettingsService } from "./storage-settings-runtime";
import type { StorageSettingsService } from "./storage-settings-service";
import { handleStorageSettingsCommands } from "./ipc/storage-settings-commands";
import { createLocalBackupController } from "./ipc/local-backup-commands";
import { createBookShareController } from "./ipc/book-share-commands";
import { isForbiddenRendererCommand } from "./ipc/forbidden-commands";
import { handleDwPresetCommands } from "./ipc/dw-preset-commands";
import {
  cancelDwPresetTestInAgent,
  handleDwPresetTestRunCommands
} from "./ipc/dw-preset-test-run-commands";
import { runStorageSmoke } from "./smoke-storage";
import {
  recordUsageObservation,
  type UsageRunContext
} from "./usage-observation";
import {
  handleConversationExportCommands,
  disposeConversationExports
} from "./ipc/conversation-export-commands";
import {
  acquireConversationOperation,
  releaseConversationRuns
} from "./ipc/conversation-operation-guard";
import { releaseDrainedAgentRun } from "./ipc/agent-run-drain";
import {
  createRendererStateFlushCoordinator,
  RendererCloseCancelled,
  RendererUnresponsiveError
} from "./renderer-state-flush";
import { createWindowUnresponsiveGuard } from "./window-unresponsive-guard";
import {
  DEVELOPMENT_CONTROL_DIRECTORY_ENV,
  EXTERNAL_CONTROL_LAUNCH_FLAG,
  ExternalControlError,
  createClientConfirmDialog,
  createExternalControl,
  resolveExternalControlPaths
} from "../extras/external-control";
import { createRelayService } from "./external-relay/service";
import {
  createOfficialMcp,
  handleOfficialMcpCommand,
  isOfficialMcpCommand
} from "./external-relay/official";
import { createGracefulShutdown } from "./graceful-shutdown";
import {
  createShutdownDiagnostics,
  type QuitEntry
} from "./shutdown-diagnostics";
import { runShutdownStep, type ShutdownStepEvent } from "./shutdown-step";
import {
  guardConversationWindowClose,
  WindowCloseVetoed
} from "./conversation-window-close";
import { createDesktopWindow } from "./create-desktop-window";
import {
  type createDesktopDeviceSync,
  registerDeviceSyncIpc
} from "../extras/device-sync";
import { handleRendererStateCommands } from "./ipc/renderer-state-commands";
import { handleAgentTeamCommands } from "./ipc/agent-team-commands";
import {
  protocol,
  powerMonitor,
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  shell
} from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BookImagesPickResultSchema,
  BookSchema,
  SaveDocumentResultSchema,
  CatalogDraftSectionSchema,
  CreateDraftSectionsResultSchema,
  CatalogDraftRecoverySaveResultSchema,
  CatalogDraftRecoverySchema,
  CatalogLibrarySchema,
  CatalogLibraryGroupSchema,
  CatalogLibraryEntrySchema,
  APP_ALERT_ACKNOWLEDGE_DESKTOP_CHANNEL,
  APP_ALERT_GET_CHANNEL,
  AppAlertDesktopRevisionSchema,
  AppAlertSnapshotSchema,
  CatalogIndexSnapshotSchema,
  CatalogReadDocumentResultSchema,
  ReadWritingContextResultSchema,
  CatalogSnapshotSchema,
  CommandEnvelopeSchema,
  DeleteCatalogProjectResultSchema,
  DeleteBookResultSchema,
  DeleteDraftSectionResultSchema,
  MoveDraftSectionResultSchema,
  DuplicateCatalogProjectResultSchema,
  ExportAcademicManuscriptResultSchema,
  ExportLongManuscriptResultSchema,
  ExportShortManuscriptResultSchema,
  ExternalLibrarySelectionResultSchema,
  ImportLibraryEntriesResultSchema,
  GeneralSettingsSnapshotSchema,
  IPC_COMMAND_CHANNEL,
  IPC_EVENT_CHANNEL,
  UPDATE_CHECK_CHANNEL,
  UPDATE_DOWNLOAD_CHANNEL,
  UPDATE_GET_STATE_CHANNEL,
  UPDATE_INSTALL_CHANNEL,
  UPDATE_STATE_EVENT_CHANNEL,
  VOICE_TTS_EVENT_CHANNEL,
  LibraryAgentSettingsSchema,
  LongApplyOperationsResultSchema,
  LongRestoreOperationsResultSchema,
  LongApplyLegacySyncResultSchema,
  LongAgentSettingsSchema,
  LongCommitChapterResultSchema,
  LongDeleteLedgerCommitResultSchema,
  LongImportPortableResultSchema,
  LongChooseContinuationImportSourceResultSchema,
  LongImportContinuationResultSchema,
  LongPreviewContinuationImportAtPathResultSchema,
  LongPreviewLegacySyncAtPathResultSchema,
  LongChooseLegacySyncSourceResultSchema,
  LongListBooksResultSchema,
  LongResolveConflictsResultSchema,
  LongOpenBookResultSchema,
  LongPreviewOperationsResultSchema,
  LongReadDocumentResultSchema,
  LongReadAgentsMdResultSchema,
  LongRemoveBookResultSchema,
  LongSearchResultSchema,
  LongWorkspaceIndexResultSchema,
  LongWriteChapterResultSchema,
  LongWriteDocumentResultSchema,
  LongWriteAgentsMdResultSchema,
  RemoveLibraryEntryResultSchema,
  MoveLibraryEntryResultSchema,
  WorkspaceAgentSettingsSchema,
  SystemEventEnvelopeSchema,
  SystemHealthPayloadSchema,
  SystemReadyEventEnvelopeSchema,
  UnregisterCatalogProjectResultSchema,
  WriteWritingContextResultSchema,
  WorkspaceDirectorySettingsSchema,
  createDefaultAppearanceSettings,
  createDefaultGeneralSettings,
  createEnvelope,
  isUnsupportedDeveloperRoleError,
  type AgentRuntimeRef,
  type AppearanceSettings,
  type AppAlertSnapshot,
  type CommandEnvelope,
  type CommandResult,
  type GeneralSettings,
  type SystemEventEnvelope,
  type UpdateState,
  type UtilityWorkerName
} from "@deepwrite/contracts";
import { createId, nowIso } from "@deepwrite/shared";
import { AppearanceService } from "./appearance-service";
import { AgentTeamConfigStore } from "./agent-team-config-store";
import { GeneralSettingsStore } from "./general-settings-store";
import { VoiceService } from "./voice/voice-service";
import { createSiteToolAccess } from "./deepwrite-site-tools";
import { VoiceTtsService } from "./voice/tts-service";
import { ImageService } from "./image/image-service";
import { handleImageCommands } from "./image/image-commands";
import { handleWebSearchCommands } from "./web-search/web-search-commands";
import type { WebSearchService } from "./web-search/web-search-service";
import { CoverRenderService } from "../extras/book-identity/cover-render-service";
import { handleBookIdentityCommands } from "../extras/book-identity/commands";
import {
  installCoverProtocolHandler,
  registerCoverScheme
} from "../extras/book-identity/cover-protocol";
import { handleBookIdentitySubmission } from "../extras/book-identity/submit-bridge";
import {
  handleTeamManagementCommand,
  teamModelChoices
} from "./team-management-bridge";
import { teamPromptReviews } from "./team-prompt-reviews";
import { handlePresetManagementCommand } from "./preset-management-bridge";
import { presetChangeReviews } from "./preset-change-reviews";
import { handleVoiceCommands } from "./ipc/voice-commands";
import {
  installVoicePermissions,
  requestVoiceMicrophoneAccess
} from "./voice-permissions";
import { resolveContextCompactionRun } from "./context-compaction-run";
import { ModelConfigStore } from "./model-config-store";
import { electronRemoteFetch } from "./electron-remote-fetch";
import { isTestEnvironment } from "./test-environment";
import {
  applyNetworkProxyPreference,
  waitForNetworkProxyPreference
} from "./network-proxy-preference";
import { listRemoteModels } from "./list-remote-models";
import { ModelUsageStore } from "./model-usage-store";
import { SoftwareTokenUsageReporter } from "./software-token-usage-reporter";
import { WeMediaAgentConfigStore } from "./wemedia-agent-config-store";
import { AcademicAgentConfigStore } from "./academic-agent-config-store";
import { LibraryAgentConfigStore } from "./library-agent-config-store";
import { LongAgentConfigStore } from "./long-agent-config-store";
import { MysteryAgentConfigStore } from "./mystery-agent-config-store";
import { applyNativeAppearanceChrome } from "./native-appearance-chrome";
import { exportAcademicManuscript } from "./academic-manuscript-export";
import { exportShortManuscript } from "./short-manuscript-export";
import { exportLongManuscript } from "./long-manuscript-export";
import { UtilityCommandTimeoutError, UtilitySupervisor } from "./supervisor";
import { runApplicationSmoke, smokeErrorMessage } from "./smoke";
import {
  catalogCommandTimeoutMessage,
  catalogCommandTimeoutMs
} from "./catalog-command-timeout";
import {
  AGENT_CORE_QUERY_COMMANDS,
  authorizeMainInternalCommand,
  type MainInternalCommandActiveRun
} from "./internal-command-authorizer";
import { WorkspaceAgentConfigStore } from "./workspace-agent-config-store";
import { WorkspaceDirectoryStore } from "./workspace-directory-store";
import { UpdateService } from "./update-service";
import {
  confirmUpdateInstall,
  showFailedUpdateNotice
} from "./update-install-guard";
import { AppAlertStore } from "./app-alert-store";
import { MarketplaceClient } from "./marketplace-client";
import {
  CloudBackupService,
  registerCloudBackupIpc
} from "../extras/cloud-backup";
import { ContinuationImportPreviewRegistry } from "./continuation-import-preview-registry";
import { ImportPreviewRegistry } from "./import-preview-registry";
import {
  handleLibraryPackageCommands,
  type LibraryPackagePreviewSource
} from "./ipc/library-package-commands";
import { LegacySyncPreviewRegistry } from "./legacy-sync-preview-registry";
import { readExternalLibraryEntries } from "./external-library-import";
import { createMainWindowStartupGate } from "./main-window-startup-gate";
import {
  canOpenNotificationSettings,
  openNotificationSettings
} from "./notification-settings";
import { createTaskNotifier } from "./task-notification";
import { configureBootstrapEnvironment } from "./bootstrap-environment";
import { handleModelCommands } from "./ipc/model-commands";
import { ModelTestRegistry } from "./ipc/model-test-registry";
import { handleAppearanceCommands } from "./ipc/appearance-commands";
import {
  installAppearanceFontProtocolHandler,
  registerAppearanceFontScheme
} from "./appearance-font-protocol";
import { registerMarketplaceIpc } from "./ipc/marketplace-ipc";
import {
  registerAgentTeamMarketplaceIpc,
  type AgentTeamMarketplaceClient
} from "../extras/agent-team-marketplace";
import { registerPlazaIpc, type PlazaClient } from "../extras/plaza";
import { registerFeedbackIpc, type FeedbackClient } from "../extras/feedback";
import {
  registerRankRadarIpc,
  type RankRadarService
} from "../extras/rank-radar";
import { rejectedResult } from "./ipc/errors";

const privilegedSchemes: Parameters<
  typeof protocol.registerSchemesAsPrivileged
>[0] = [];
const schemeCollector = {
  registerSchemesAsPrivileged(schemes: typeof privilegedSchemes) {
    privilegedSchemes.push(...schemes);
  }
};
registerAppearanceFontScheme(schemeCollector);
registerCoverScheme(schemeCollector);
registerBookImageScheme(schemeCollector);
protocol.registerSchemesAsPrivileged(privilegedSchemes);
const sharedConfigurationDefault = applyDevelopmentProfile(app);
// macOS activates a launched app even when its window is shown inactive.
if (process.platform === "darwin" && isTestEnvironment(app.isPackaged))
  app.setActivationPolicy("accessory");
const hasSingleInstanceLock = acquireStorageInstanceLock(app);
// A second instance must not write diagnostics into a profile being migrated.
if (!hasSingleInstanceLock) app.exit(0);
let storageBootstrap: ReturnType<typeof initializeStorageLocation> | undefined;
let configurationPath = app.getPath("userData");
if (hasSingleInstanceLock) {
  try {
    storageBootstrap = initializeStorageLocation(app);
    configurationPath = resolveConfigurationProfile(
      sharedConfigurationDefault,
      app.getPath("userData")
    );
    prepareConfigurationEncryption(configurationPath, app.getPath("userData"));
  } catch (error) {
    dialog.showErrorBox(
      nativeText("storageReadFailure"),
      error instanceof Error ? error.message : nativeText("checkUserData")
    );
    app.exit(1);
  }
}
configureLinuxSecretStorage(app.commandLine);
const desktopStartup = createDesktopStartup();

interface ActiveRun extends MainInternalCommandActiveRun {
  correlationId: string;
  runtime: AgentRuntimeRef;
  usageContext?: UsageRunContext;
}

const activeRuns = new Map<string, ActiveRun>();
const terminalRuns = new Set<string>();
const pendingUsageContexts = new Map<string, UsageRunContext>();
const modelTestRegistry = new ModelTestRegistry();
const dwPresetTestRegistry = new ModelTestRegistry();
let smokeEventTap: ((event: SystemEventEnvelope) => void) | undefined;
let mainWindow: BrowserWindow | undefined;
let modelConfigStore: ModelConfigStore | undefined;
let modelUsageStore: ModelUsageStore | undefined;
let softwareTokenUsageReporter: SoftwareTokenUsageReporter | undefined;
let agentTeamConfigStore: AgentTeamConfigStore | undefined;
let appearanceService: AppearanceService | undefined;
let generalSettingsStore: GeneralSettingsStore | undefined;
let voiceService: VoiceService | undefined;
let voiceTtsService: VoiceTtsService | undefined;
let imageService: ImageService | undefined;
let webSearchService: WebSearchService | undefined;
let coverRenderService: CoverRenderService | undefined;
let extrasAgentService: ExtrasAgentService;
let libraryAgentConfigStore: LibraryAgentConfigStore | undefined;
let longAgentConfigStore: LongAgentConfigStore | undefined;
let wemediaAgentConfigStore: WeMediaAgentConfigStore | undefined;
let academicAgentConfigStore: AcademicAgentConfigStore | undefined;
let mysteryAgentConfigStore: MysteryAgentConfigStore | undefined;
let cachedAppearanceSettings: AppearanceSettings =
  createDefaultAppearanceSettings();
let cachedGeneralSettings: GeneralSettings = createDefaultGeneralSettings();
let officialAgentStore: OfficialAgentStore | undefined;
let officialAgentStoreDir: string | undefined;
let unsubscribeOfficialAgentStore: (() => void) | undefined;
const officialAgentTokenCache = new OfficialAgentSessionTokenCache();
const manualRevisionWatcher = createManualRevisionWatcher({
  async resolveProjectDir(workspace, bookId) {
    const source: "catalog" | "long" | "mystery" =
      workspace === "mystery"
        ? "mystery"
        : workspace === "long"
          ? "long"
          : "catalog";
    const result = await supervisor.requestCommand(
      "core",
      createEnvelope(
        "externalControl.locateProject",
        { source, projectId: bookId },
        { id: createId("cmd_mr_locate") }
      ),
      10_000
    );
    if (result.status !== "accepted") return null;
    const parsed = ExternalControlLocateProjectResultSchema.safeParse(
      result.payload
    );
    return parsed.success ? parsed.data.projectDirectory : null;
  },
  onChanged(bookId) {
    broadcastEvent(
      SystemEventEnvelopeSchema.parse(
        createEnvelope(
          "externalControl.resource_changed",
          { domain: "manual_revisions", resourceId: bookId },
          { id: createId("evt_mr_watch") }
        )
      )
    );
  }
});

function isLoopbackHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
    );
  } catch {
    return false;
  }
}

function resolveOfficialAgentSiteApiBaseUrl(): string | undefined {
  if (!isTestEnvironment(app.isPackaged)) return undefined;
  const override = process.env.DEEPWRITE_SITE_AGENT_API_BASE_URL?.trim();
  if (!override || !isLoopbackHttpUrl(override)) return undefined;
  return override;
}

async function resolveSiteOfficialApiKey(): Promise<string | undefined> {
  if (!modelConfigStore) return undefined;
  const current = await modelConfigStore.list();
  const configured = current.models.find(
    (model) => isDeepWriteSiteOfficialModel(model) && model.hasApiKey
  );
  if (!configured) return undefined;
  const resolved = await modelConfigStore.resolveDraftApiKey({
    id: configured.id
  });
  return resolved?.trim() || undefined;
}

const siteTools = createSiteToolAccess(resolveSiteOfficialApiKey);

const officialAgentDebouncedSync = createOfficialAgentDebouncedSync(
  async (work) => {
    const { workId, target } = work;
    if (quitting || shutdownComplete) return;
    const store = requireOfficialAgentStore();
    const state = store.getStateSync();
    if (!state.hasSiteApiKey || !state.selectedHostId) return;
    await syncOfficialAgentWork(
      {
        store,
        tokenCache: officialAgentTokenCache,
        resolveSiteApiKey: resolveSiteOfficialApiKey,
        request: supervisor.requestCommand.bind(supervisor),
        requireWorkspaceAgentConfigStore,
        requireLongAgentConfigStore,
        requireWeMediaAgentConfigStore,
        requireAcademicAgentConfigStore,
        requireMysteryAgentConfigStore,
        debouncedSync: officialAgentDebouncedSync,
        fetch: electronRemoteFetch,
        siteApiBaseUrl: resolveOfficialAgentSiteApiBaseUrl()
      },
      isNonLongExternalAgentWorkType(target)
        ? { workId, workType: target }
        : { workId, longAgentId: target },
      work
    );
  },
  1_500
);
function createLocalAgent(provider: LocalAgentProvider): LocalAgentSetup {
  return new LocalAgentSetup(provider, {
    directory: configurationPath,
    activeCodexDir: () => localAgent.codex.activeCodexDir(),
    openExternal: (url) => shell.openExternal(url),
    request: (target, command, timeout) =>
      supervisor.requestCommand(target, command, timeout),
    hasRun: () =>
      [...activeRuns.values()].some((run) => run.runtime.provider === provider),
    choose: async () => {
      const choice = await dialog.showOpenDialog({
        properties: ["openFile", "noResolveAliases"]
      });
      return choice.canceled ? undefined : choice.filePaths[0];
    }
  });
}
const localAgent = {
  codex: createLocalAgent("codex"),
  "claude-code": createLocalAgent("claude-code"),
  pi: createLocalAgent("pi")
};
const antigravitySetup: AntigravitySetup = new AntigravitySetup({
  userDataPath: app.getPath("userData"),
  allowTestOverrides: isTestEnvironment(app.isPackaged),
  fetch: (url, init) =>
    fetchAntigravity(url, init, antigravitySetup.useSystemProxy),
  request: (target, command, timeout) =>
    supervisor.requestCommand(target, command, timeout),
  hasRun: () =>
    [...activeRuns.values()].some(
      ({ runtime }) => runtime.provider === "antigravity"
    ),
  changed: (state) =>
    broadcastEvent(
      SystemEventEnvelopeSchema.parse(
        createEnvelope("antigravity.setupChanged", state, {
          id: createId("evt_antigravity_setup")
        })
      )
    )
});
type CommandRoute = (
  event: Electron.IpcMainInvokeEvent,
  rawCommand: unknown
) => Promise<CommandResult>;
let commandRoute: CommandRoute | undefined;
const externalControl = createExternalControl({
  configurationDirectory: () => configurationPath,
  // Development and packaged builds each keep their own default port.
  http: { preferredPort: app.isPackaged ? 39217 : 39218 },
  paths: resolveExternalControlPaths({
    homeDirectory: app.getPath("home"),
    packaged: app.isPackaged,
    developmentDirectory: process.env[DEVELOPMENT_CONTROL_DIRECTORY_ENV]
  }),
  app: {
    appVersion: app.getVersion(),
    platform: process.platform,
    rendererReady: isMainWindowRendererReady,
    ensureWindow: ensureMainWindowReady,
    requestRestart: ({ force }) => {
      if (updateService?.getState().status === "installing") {
        throw new ExternalControlError(
          "external.app_unavailable",
          "DeepWrite 正在安装更新，暂时不能重启。"
        );
      }
      if (
        quitting ||
        shutdownComplete ||
        externalRestartPending ||
        storageSettingsService?.busy ||
        localBackupController.isBusy() ||
        bookShareController.isBusy()
      ) {
        throw new ExternalControlError(
          "external.busy",
          "DeepWrite 正在执行退出、存储迁移或备份操作，暂时不能重启。"
        );
      }
      if (!force && activeRuns.size > 0) {
        throw new ExternalControlError(
          "external.busy",
          "当前有智能体正在运行，暂时不能重启 DeepWrite。请等待任务结束、先调用 stop_agent_run，或传 force: true 强制重启。"
        );
      }
      externalRestartPending = true;
      externalRestartForce = force;
      const timer = setTimeout(
        () => beginGracefulShutdown({ entry: "external-restart" }),
        100
      );
      timer.unref();
      return {
        restarted: false,
        restarting: true,
        forced: force,
        previousPid: process.pid
      };
    },
    activeRunCount: () => activeRuns.size,
    activeResourceIds: () => activeRunResourceIds(activeRuns.values()),
    generalSettings: () => cachedGeneralSettings,
    core: (command, timeoutMs) =>
      supervisor.requestCommand("core", command, timeoutMs),
    command: routeExternalCommand,
    broadcastChange: (change) =>
      broadcastEvent(
        SystemEventEnvelopeSchema.parse(
          createEnvelope("externalControl.resource_changed", change, {
            id: createId("evt_external_changed")
          })
        )
      ),
    agentTeams: () => requireAgentTeamConfigStore().list(),
    syncBookPreset: (bookId, type, preset) =>
      requireAgentTeamConfigStore().syncBookPreset(bookId, type, preset),
    dataDirectory: () => app.getPath("userData")
  },
  sendWindowRequest: (id, request) =>
    broadcastEvent(
      SystemEventEnvelopeSchema.parse(
        createEnvelope("externalControl.window_request", request, { id })
      )
    ),
  homeDirectory: app.getPath("home"),
  connection: bridgeConnection,
  confirmClient: createClientConfirmDialog({
    getWindow: () => mainWindow,
    showWindow: () => showMainWindow()
  })
});
const externalRelay = createRelayService({
  directory: join(app.getPath("userData"), "external-relay"),
  version: app.getVersion(),
  allowLoopback: !app.isPackaged,
  externalControl,
  rendererReady: isMainWindowRendererReady,
  changed: (payload) =>
    broadcastEvent(
      SystemEventEnvelopeSchema.parse(
        createEnvelope("externalRelay.changed", payload, {
          id: createId("evt_relay")
        })
      )
    )
});
let utilitiesStarted = false;
let nativeAppearanceListenerBound = false;
let workspaceAgentConfigStore: WorkspaceAgentConfigStore | undefined;
let workspaceDirectoryStore: WorkspaceDirectoryStore | undefined;
let virtualDirectory: VirtualDirectoryService | undefined;
function directoryService() {
  const defaultRootPath = join(app.getPath("documents"), "DeepWrite-Virtual");
  const defaultRootCandidates = [
    defaultRootPath,
    join(app.getPath("home"), "DeepWrite-Virtual")
  ];
  try {
    defaultRootCandidates.push(
      join(app.getPath("desktop"), "DeepWrite-Virtual")
    );
  } catch {
    // Some Linux environments do not define an XDG desktop directory.
  }
  return (virtualDirectory ??= new VirtualDirectoryService({
    external: externalControl,
    configurationPath,
    userDataPath: app.getPath("userData"),
    defaultRootPath,
    defaultRootCandidates,
    loadImages: createBookImageExportLoader((command) =>
      supervisor.requestCommand("core", command, 0)
    ),
    appVersion: app.getVersion(),
    presetsEnabled: () => cachedGeneralSettings.experimentalDwPreset === true,
    activeRun: (id) => activeRunResourceIds(activeRuns.values()).has(id),
    limits: async () => ({
      installationDirectory: installationDirectory(process.execPath),
      configurationPath,
      userDataPath: app.getPath("userData"),
      workspaceDirectory: (await requireWorkspaceDirectoryStore().list()).path,
      home: app.getPath("home")
    }),
    publish: (snapshot) =>
      broadcastEvent(
        SystemEventEnvelopeSchema.parse(
          createEnvelope("virtualDirectory.stateChanged", snapshot, {
            id: createId("evt_virtual_directory")
          })
        )
      )
  }));
}
let bookTemplateStore: BookTemplateStore | undefined;
let storageSettingsService: StorageSettingsService | undefined;
let quitting = false;
let shutdownComplete = false;
let forceClosePromptOpen = false;
const windowCloseGuards = new WeakMap<
  BrowserWindow,
  ReturnType<typeof guardConversationWindowClose>
>();
let externalRestartPending = false;
let externalRestartForce = false;
let menuBarTray: Tray | undefined;
let updateService: UpdateService | undefined;
let appAlertStore: AppAlertStore | undefined;
let marketplaceClient: MarketplaceClient | undefined;
const officialMcp = createOfficialMcp({
  directory: join(app.getPath("userData"), "external-relay"),
  marketplace: () => marketplaceClient,
  siteKey: resolveSiteOfficialApiKey,
  relay: externalRelay
});
let agentTeamMarketplaceClient: AgentTeamMarketplaceClient | undefined;
let plazaClient: PlazaClient | undefined;
let feedbackClient: FeedbackClient | undefined;
let rankRadarService: RankRadarService | undefined;
let cloudBackupService: CloudBackupService | undefined;
let deviceSyncService: ReturnType<typeof createDesktopDeviceSync> | undefined;
const shutdownDiagnostics = createShutdownDiagnostics(desktopStartup.log);
const windowUnresponsiveGuard = createWindowUnresponsiveGuard({
  log: desktopStartup.log,
  promptDelayMs: 10_000,
  shouldSuppressPrompt: () => forceClosePromptOpen || shutdownComplete,
  onUnresponsive: (_window, senderId) =>
    rendererStateFlush.markUnresponsive(senderId),
  promptRecovery: async (window, signal) => {
    const parent = BrowserWindow.fromId(window.id);
    if (!parent) return "wait";
    const response = await showWindowRecoveryPrompt(parent, signal, {
      title: nativeText("windowUnresponsiveTitle"),
      detail: nativeText("windowUnresponsiveDetail"),
      buttons: [
        nativeText("keepWaiting"),
        nativeText("reloadWindow"),
        nativeText("forceQuit")
      ]
    });
    if (response === 1) return "reload";
    if (response === 2) return "force-quit";
    return "wait";
  },
  onReload: (window) => window.webContents.reload(),
  onForceQuit: (window) => {
    const parent = BrowserWindow.fromId(window.id);
    if (!parent) return;
    beginGracefulShutdown({ entry: "force-quit", retryPending: false });
    windowCloseGuards.get(parent)?.forceDestroy();
  }
});
const rendererStateFlush = createRendererStateFlushCoordinator(65_000, {
  handshakeTimeoutMs: 5_000,
  isUnresponsive: (senderId) =>
    windowUnresponsiveGuard.isSenderUnresponsive(senderId),
  reveal: (window) => {
    if (mainWindow && mainWindow === window) revealMainWindow(mainWindow);
  },
  onReadiness: (senderId, enabled) =>
    shutdownDiagnostics.writeWindowClose(
      enabled ? "renderer.flush.registered" : "renderer.flush.unregistered",
      { senderId }
    ),
  log: (event, details) => shutdownDiagnostics.writeWindowClose(event, details)
});
const continuationImportPreviews = new ContinuationImportPreviewRegistry();
const libraryPackagePreviews =
  new ImportPreviewRegistry<LibraryPackagePreviewSource>({
    idPrefix: "library-package-preview",
    expiredMessage: "导入预览已失效，请重新选择。",
    ttlMs: 30 * 60 * 1_000,
    now: Date.now
  });
const legacySyncPreviews = new LegacySyncPreviewRegistry();
const localBackupController = createLocalBackupController();
const bookShareController = createBookShareController();
const mainWindowStartupGate = createMainWindowStartupGate(() =>
  showMainWindow()
);
const subagentCallJournal = createSubagentCallJournal();

const taskNotifier = createTaskNotifier({
  isEnabled: () => cachedGeneralSettings.taskNotification,
  getWindow: () => mainWindow,
  onActivate: () => showMainWindow(),
  onEnableRefused: () =>
    broadcastEvent(
      SystemEventEnvelopeSchema.parse(
        createEnvelope(
          "system.notification_blocked",
          { canOpenSettings: canOpenNotificationSettings() },
          { id: createId("evt_notification_blocked") }
        )
      ) as SystemEventEnvelope
    )
});

const trustedWindows = new TrustedWindowRegistry();
const detachedIpc = createDetachedIpc(trustedWindows);
async function readyMainWindow() {
  if (!(await ensureMainWindowReady()))
    throw new Error("Main window unavailable");
  return requireMainWindow();
}
const detachedWindows = new DetachedWindowManager({
  registry: trustedWindows,
  log: desktopStartup.log,
  getMainWindow: () => mainWindow,
  getAppearance: () => cachedAppearanceSettings,
  onCreated: attachWindowResources,
  onChange: (windows) =>
    detachedIpc.broadcast({ type: "detachedWindows.stateChanged", windows }),
  beforeClose: async (window, key, restore) => {
    const result = await detachedIpc.request(window);
    if (result.approved && restore && key !== "more-feature:chat-assistant") {
      // Returning a full page can also unmount an unrelated editor in the main window.
      const main = await readyMainWindow();
      if (!(await detachedIpc.request(main)).approved)
        return { approved: false };
    }
    return result;
  },
  onReturn: async (key, teamId) => {
    const window = await readyMainWindow();
    revealMainWindow(window);
    detachedIpc.returned(window, key, teamId);
  }
});

function broadcastEvent(event: SystemEventEnvelope, synced = false): void {
  if (event.type === "externalControl.resource_changed") {
    virtualDirectory?.reconcile();
    if (!synced) deviceSyncService?.notifyLocalChange();
  }
  for (const window of BrowserWindow.getAllWindows()) {
    if (
      !window.isDestroyed() &&
      trustedWindows.hasContents(window.webContents)
    ) {
      window.webContents.send(IPC_EVENT_CHANNEL, event);
    }
  }
}

function relaunchDesktopApp(): void {
  const rawArgs = process.argv
    .slice(1)
    .filter((arg) => arg !== EXTERNAL_CONTROL_LAUNCH_FLAG);
  const args = externalRestartPending
    ? [...rawArgs, EXTERNAL_CONTROL_LAUNCH_FLAG]
    : rawArgs;
  const execPath = process.env.APPIMAGE;
  app.relaunch(execPath ? { execPath, args } : { args });
}

async function flushWindowState(
  window: BrowserWindow | undefined
): Promise<void> {
  await rendererStateFlush.request(window);
  const started = Date.now();
  shutdownDiagnostics.write("workspace-directory.wait");
  try {
    await workspaceDirectoryStore?.waitForWrites();
    shutdownDiagnostics.write("workspace-directory.completed", {
      elapsedMs: Date.now() - started
    });
  } catch (error) {
    shutdownDiagnostics.write("workspace-directory.failed", {
      elapsedMs: Date.now() - started
    });
    throw error;
  }
}

function logShutdownStep(event: ShutdownStepEvent): void {
  shutdownDiagnostics.write("cleanup.step", event);
}

function isForceCloseEligible(window: BrowserWindow, error: unknown): boolean {
  if (window.isDestroyed()) return false;
  if (
    error instanceof RendererUnresponsiveError &&
    error.reason === "handshake_timeout"
  )
    return true;
  return (
    (error instanceof RendererUnresponsiveError ||
      (error instanceof WindowCloseVetoed && error.reason === "timeout")) &&
    (window.webContents.isCrashed() ||
      windowUnresponsiveGuard.isWindowUnresponsive(window.id))
  );
}

let activeRecoveryPrompt:
  { controller: AbortController; done: Promise<void> } | undefined;

async function showWindowRecoveryPrompt(
  window: BrowserWindow,
  signal: AbortSignal,
  options: { title: string; detail: string; buttons: string[] }
): Promise<number> {
  if (activeRecoveryPrompt?.controller.signal.aborted) {
    await activeRecoveryPrompt.done;
  }
  if (forceClosePromptOpen || signal.aborted || window.isDestroyed()) return 0;
  forceClosePromptOpen = true;
  const nativeDialog = new AbortController();
  let finishPrompt!: () => void;
  const entry = {
    controller: nativeDialog,
    done: new Promise<void>((resolve) => {
      finishPrompt = resolve;
    })
  };
  activeRecoveryPrompt = entry;
  const dismiss = () => nativeDialog.abort();
  signal.addEventListener("abort", dismiss, { once: true });
  let response: number;
  try {
    revealMainWindow(window);
    ({ response } = await dialog.showMessageBox(window, {
      ...options,
      signal: nativeDialog.signal,
      type: "warning",
      message: options.title,
      defaultId: 0,
      cancelId: 0,
      noLink: true
    }));
  } finally {
    signal.removeEventListener("abort", dismiss);
    forceClosePromptOpen = false;
    if (activeRecoveryPrompt === entry) activeRecoveryPrompt = undefined;
    finishPrompt();
  }
  // Let the native dialog finish dismissing before reloading or destroying its owner.
  await new Promise<void>((resolve) => setImmediate(resolve));
  return signal.aborted || window.isDestroyed() ? 0 : response;
}

const gracefulShutdown = createGracefulShutdown({
  flushRenderer: async () => {
    if (externalRestartPending && externalRestartForce) {
      await detachedWindows.destroyAll();
      await Promise.race([
        flushWindowState(mainWindow),
        new Promise<void>((resolve) => setTimeout(resolve, 5_000))
      ]).catch(() => undefined);
      // Explicit force restarts may discard unsaved edits.
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
      return;
    }
    if (!(await detachedWindows.closeAll())) throw new RendererCloseCancelled();
    // Storage migration already awaited this flush before accepting the IPC request.
    const window = mainWindow;
    if (window && !window.isDestroyed()) {
      const guard = windowCloseGuards.get(window);
      if (!guard) throw new Error("Window close guard is unavailable.");
      await guard.request(Boolean(storageSettingsService?.restartPending));
    }
  },
  shutdownUtilities: async (installUpdate) => {
    shutdownDiagnostics.write("cleanup.begin");
    // Needs Core, so it comes before the workers stop.
    await runShutdownStep(
      "device-sync-flush",
      8_000,
      () => deviceSyncService?.flush(),
      logShutdownStep
    );
    supervisor.beginShutdown();
    officialAgentDebouncedSync.cancel();
    const cleanup = Promise.all([
      runShutdownStep(
        "device-sync",
        1_000,
        () => deviceSyncService?.close(),
        logShutdownStep
      ),
      runShutdownStep(
        "cloud-backup",
        1_500,
        () => cloudBackupService?.close(),
        logShutdownStep
      ),
      runShutdownStep(
        "antigravity-setup",
        1_500,
        () => antigravitySetup.shutdown(),
        logShutdownStep
      ),
      runShutdownStep(
        "update-download",
        1_500,
        () => updateService?.close(),
        logShutdownStep
      ),
      runShutdownStep(
        "external-relay",
        2300,
        () => externalRelay.shutdown(!installUpdate && externalRestartPending),
        logShutdownStep
      ),
      runShutdownStep(
        "manual-revision-watcher",
        1_000,
        () => {
          manualRevisionWatcher.closeAll();
        },
        logShutdownStep
      ),
      runShutdownStep(
        "virtual-directory",
        1500,
        () => virtualDirectory?.stop(),
        logShutdownStep
      ),
      runShutdownStep(
        "external-control",
        1_500,
        () =>
          externalControl.stop({
            updating: installUpdate,
            restarting:
              !installUpdate &&
              (externalRestartPending ||
                Boolean(storageSettingsService?.restartPending))
          }),
        logShutdownStep
      )
    ]);
    try {
      await supervisor.shutdownAll();
    } finally {
      // Capture the final trace events emitted by a draining Agent.
      await Promise.all([
        cleanup,
        runShutdownStep(
          "diagnostic-journal",
          2_000,
          () => subagentCallJournal.close(),
          logShutdownStep
        )
      ]);
    }
  },
  logStep: logShutdownStep,
  flushUsage: () => modelUsageStore?.flush(),
  reportUsage: () => softwareTokenUsageReporter?.reportBeforeShutdown(),
  complete(installUpdate) {
    shutdownDiagnostics.write("cleanup.completed");
    shutdownComplete = true;
    destroyMenuBarTray();
    if (installUpdate && updateService) updateService.quitAndInstall();
    else {
      if (storageSettingsService?.restartPending || externalRestartPending) {
        app.releaseSingleInstanceLock();
        relaunchDesktopApp();
      }
      app.quit();
    }
  },
  cancel(error) {
    shutdownDiagnostics.cancel(
      error instanceof RendererCloseCancelled
        ? "cancelled"
        : error instanceof RendererUnresponsiveError
          ? error.reason
          : error instanceof WindowCloseVetoed
            ? error.reason
            : "save-failed"
    );
    if (mainWindow && !mainWindow.isDestroyed()) revealMainWindow(mainWindow);
    quitting = false;
    externalRelay.cancelRestart();
    externalRestartPending = false;
    externalRestartForce = false;
    if (storageSettingsService?.restartPending) {
      storageSettingsService.cancelRestart();
      dialog.showErrorBox(
        nativeText("migrationCancelled"),
        nativeText("migrationCancelledDetail")
      );
    }
  },
  onPendingRetry() {
    if (mainWindow && !mainWindow.isDestroyed()) {
      windowCloseGuards.get(mainWindow)?.retry();
    }
  }
});

function beginGracefulShutdown(
  options: {
    installUpdate?: boolean;
    entry?: QuitEntry;
    retryPending?: boolean;
  } = {}
): void {
  if (shutdownComplete) return;
  shutdownDiagnostics.begin(
    options.entry ?? "native-quit",
    mainWindow && !mainWindow.isDestroyed() ? mainWindow.id : undefined
  );
  quitting = true;
  gracefulShutdown.begin(options);
}

type AgentEventEnvelope = Extract<
  SystemEventEnvelope,
  {
    type:
      | "agent.evaluation_snapshot"
      | "agent.turn_started"
      | "agent.retry_scheduled"
      | "agent.queue_status"
      | "agent.context_compaction"
      | "agent.message_delta"
      | "agent.thinking_delta"
      | "agent.message_completed"
      | "agent.usage_observed"
      | "agent.error"
      | "agent.user_input_requested"
      | "agent.steering_delivered"
      | "tool.call_stream"
      | "tool.call_requested"
      | "tool.execution_completed"
      | "extras_agent.output_updated"
      | "subagent_authoring.draft_updated"
      | "wemedia.workspace_mutation"
      | "academic.workspace_mutation"
      | "library.editor_mutation"
      | "workspace.editor_mutation"
      | "workspace.stage_selection"
      | "long.mutation_proposal"
      | "long.chapter_write_proposal"
      | "long.ledger_commit_proposal"
      | "long.ledger_commit_delete_proposal"
      | "mystery.mutation_proposal"
      | "subagent.planned"
      | "subagent.started"
      | "subagent.activity"
      | "subagent.completed"
      | "subagent.draw_updated";
  }
>;

function isAgentEvent(event: SystemEventEnvelope): event is AgentEventEnvelope {
  return (
    event.type === "agent.evaluation_snapshot" ||
    event.type === "agent.turn_started" ||
    event.type === "agent.retry_scheduled" ||
    event.type === "agent.queue_status" ||
    event.type === "agent.context_compaction" ||
    event.type === "agent.message_delta" ||
    event.type === "agent.thinking_delta" ||
    event.type === "agent.message_completed" ||
    event.type === "agent.usage_observed" ||
    event.type === "agent.error" ||
    event.type === "agent.user_input_requested" ||
    event.type === "agent.steering_delivered" ||
    event.type === "tool.call_stream" ||
    event.type === "tool.call_requested" ||
    event.type === "tool.execution_completed" ||
    event.type === "extras_agent.output_updated" ||
    event.type === "subagent_authoring.draft_updated" ||
    event.type === "wemedia.workspace_mutation" ||
    event.type === "academic.workspace_mutation" ||
    event.type === "library.editor_mutation" ||
    event.type === "workspace.editor_mutation" ||
    event.type === "workspace.stage_selection" ||
    event.type === "long.mutation_proposal" ||
    event.type === "long.chapter_write_proposal" ||
    event.type === "long.ledger_commit_proposal" ||
    event.type === "long.ledger_commit_delete_proposal" ||
    event.type === "mystery.mutation_proposal" ||
    event.type === "subagent.planned" ||
    event.type === "subagent.started" ||
    event.type === "subagent.activity" ||
    event.type === "subagent.completed" ||
    event.type === "subagent.draw_updated"
  );
}

function rememberTerminalRun(runId: string): void {
  terminalRuns.add(runId);
  while (terminalRuns.size > 2_000) {
    const oldest = terminalRuns.values().next().value as string | undefined;
    if (!oldest) {
      return;
    }
    terminalRuns.delete(oldest);
  }
}

const STRICT_INTERNAL_IPC = process.env.DEEPWRITE_STRICT_INTERNAL_IPC === "1";

function handleExtras(command: CommandEnvelope, window: BrowserWindow) {
  return extrasAgentService.handle(
    {
      dialog,
      getMainWindow: () => window,
      getWorkspaceDirectory: async () =>
        (await requireWorkspaceDirectoryStore().list()).path,
      core: (command) => supervisor.requestCommand("core", command, 60_000),
      coreLong: (command) =>
        supervisor.requestCommand("core", command, 15 * 60_000),
      chatSources: {
        core: (command) => supervisor.requestCommand("core", command, 60_000),
        listModels: () => requireModelConfigStore().list(),
        queryUsage: (query) => requireModelUsageStore().query(query),
        appVersion: () => app.getVersion()
      },
      evaluationMode: process.env.DEEPWRITE_APP_MODE === "evaluation",
      imageCapability: () =>
        imageService?.capability() ?? Promise.resolve(undefined),
      resolveModel: (modelId) =>
        isDecompositionFauxSmokeModel(modelId) ||
        isBookIdentityFauxSmokeModel(modelId)
          ? Promise.resolve(undefined)
          : requireModelConfigStore().resolve(modelId),
      resolveWebSearch,
      resolveRankRadarRoot,
      resolveContextCompaction: (runModelId) =>
        resolveContextCompactionRun(
          async () => (await requireGeneralSettingsStore().list()).settings,
          (modelId) => requireModelConfigStore().resolve(modelId),
          runModelId
        ),
      requestAgent: (command) =>
        supervisor.requestCommand("agent", command, 10_000),
      acquireConversation: (sessionId, ownerId) =>
        acquireConversationOperation(activeRuns, sessionId, "prompt", ownerId),
      activeRuns,
      terminalRuns,
      pendingUsageContexts
    },
    command
  );
}

function handleUtilityEvent(
  event: SystemEventEnvelope,
  worker: UtilityWorkerName
): void {
  if (event.type === "agent.run_drained" && worker !== "agent") return;
  if (isAgentEvent(event) && worker !== "agent") {
    return;
  }

  const validated = STRICT_INTERNAL_IPC
    ? (SystemEventEnvelopeSchema.parse(event) as SystemEventEnvelope)
    : event;
  let forwardedEvent: SystemEventEnvelope = validated;
  if (
    validated.type === "subagent.activity" &&
    validated.payload.activity.type === "model_call"
  ) {
    try {
      subagentCallJournal.enqueue(
        join(configurationPath, "diagnostics"),
        validated
      );
    } catch (error) {
      console.error("DeepWrite model call journal enqueue failed:", error);
    }
    forwardedEvent = {
      ...validated,
      payload: {
        ...validated.payload,
        activity: {
          ...validated.payload.activity,
          call: stripModelCallSnapshot(validated.payload.activity.call)
        }
      }
    };
  }
  if (validated.type === "agent.user_input_requested") {
    teamPromptReviews.receive(validated.payload);
    presetChangeReviews.receive(validated.payload);
  }
  if (validated.type === "officialAgent.dirtyFilesUpdated") {
    if (worker !== "agent") return;
    const dirtyCommand = CommandEnvelopeSchema.parse(
      createEnvelope("core.official_agent_record_dirty", validated.payload, {
        id: createId("official_agent_dirty")
      })
    );
    void supervisor
      .requestCommand("core", dirtyCommand, 30_000)
      .catch((error: unknown) => {
        console.warn(
          "DeepWrite failed to record official agent dirty files in Core:",
          error
        );
      })
      .finally(() => {
        smokeEventTap?.(validated);
        broadcastEvent(validated);
      });
    return;
  }
  if (validated.type === "decomposition.job_settled") {
    // Only Core reports task state; Main turns it into a notification.
    if (worker === "core") taskNotifier.notifyJobEvent(validated);
    return;
  }
  if (validated.type === "agent.run_drained") {
    teamPromptReviews.clear(validated.payload.runId);
    presetChangeReviews.clear(validated.payload.runId);
    releaseDrainedAgentRun(
      activeRuns,
      pendingUsageContexts,
      validated,
      rememberTerminalRun
    );
    antigravitySetup.runStateChanged();
    deviceSyncService?.notifyAgentRunning(activeRuns.size > 0);
    return;
  }
  if (validated.type === "agent.usage_observed") {
    recordUsageObservation(
      validated,
      modelUsageStore,
      activeRuns,
      pendingUsageContexts
    );
    if (
      validated.payload.status === "completed" &&
      // A provider context reading (Antigravity) feeds the context indicator
      // even when the turn made no tool call.
      (validated.payload.hadToolCall || validated.payload.context) &&
      !validated.payload.parentToolCallId &&
      !validated.payload.subagentRunId
    ) {
      broadcastEvent(validated);
    }
    return;
  }
  if (isAgentEvent(validated)) {
    const runId = validated.payload.runId;
    if (
      validated.type === "agent.message_completed" ||
      validated.type === "agent.error"
    ) {
      if (
        validated.type === "agent.error" &&
        isUnsupportedDeveloperRoleError(validated.payload.message) &&
        validated.payload.runtime?.mode === "provider" &&
        validated.payload.runtime.configId &&
        modelConfigStore
      ) {
        void modelConfigStore
          .disableDeveloperRole(validated.payload.runtime.configId)
          .catch(() => undefined);
      }
      const activeRun = activeRuns.get(runId);
      const previouslyTerminal = terminalRuns.has(runId);
      rememberTerminalRun(runId);
      taskNotifier.notifyRunEnd(validated, {
        module: (
          activeRun?.usageContext ??
          pendingUsageContexts.get(validated.context.correlationId)
        )?.module,
        decompositionJobId: activeRun?.decompositionJobId,
        previouslyTerminal
      });
      // Revoke Core authority on UI termination, but keep ownership while
      // model/tool execution drains in Agent Utility.
      if (activeRun) activeRun.accepted = false;
      else if (!previouslyTerminal && validated.payload.runtime)
        activeRuns.set(runId, {
          sessionId: validated.payload.sessionId,
          correlationId: validated.context.correlationId,
          runtime: validated.payload.runtime,
          accepted: false
        });
      pendingUsageContexts.delete(
        activeRun?.correlationId ?? validated.context.correlationId
      );
    } else if (
      // A plan, draw update, or queue status never opens a run on its own.
      validated.type !== "subagent.planned" &&
      validated.type !== "subagent.draw_updated" &&
      validated.type !== "agent.queue_status" &&
      !terminalRuns.has(runId) &&
      !activeRuns.has(runId)
    ) {
      const usageContext = pendingUsageContexts.get(
        validated.context.correlationId
      );
      activeRuns.set(runId, {
        sessionId: validated.payload.sessionId,
        correlationId: validated.context.correlationId,
        runtime: validated.payload.runtime,
        accepted: false,
        ...(usageContext ? { usageContext } : {})
      });
    }
    if (activeRuns.get(runId)?.runtime.provider === "antigravity")
      antigravitySetup.runStateChanged();
    deviceSyncService?.notifyAgentRunning(activeRuns.size > 0);
    if (
      validated.type === "agent.error" &&
      validated.payload.runtime?.provider === "antigravity"
    )
      antigravitySetup.runFailed(validated.payload.code);
    else if (
      (validated.type === "agent.turn_started" ||
        validated.type === "agent.message_completed") &&
      validated.payload.runtime?.provider === "antigravity"
    )
      antigravitySetup.runSucceeded();
  }
  smokeEventTap?.(forwardedEvent);
  broadcastEvent(forwardedEvent);
}

function handleUnexpectedExit(worker: UtilityWorkerName, reason: string): void {
  if (worker === "agent") {
    for (const [runId, run] of activeRuns) {
      const event = SystemEventEnvelopeSchema.parse(
        createEnvelope(
          "agent.error",
          {
            sessionId: run.sessionId,
            runId,
            code: "agent.utility_exited",
            message: "Agent Utility 意外退出，本轮对话已终止。",
            details: { reason },
            runtime: run.runtime
          },
          {
            id: createId("evt"),
            context: {
              correlationId: run.correlationId,
              sessionId: run.sessionId,
              runId
            }
          }
        )
      ) as SystemEventEnvelope;
      taskNotifier.notifyRunEnd(event, {
        module: run.usageContext?.module,
        decompositionJobId: run.decompositionJobId,
        previouslyTerminal: terminalRuns.has(runId)
      });
      teamPromptReviews.clear(runId);
      presetChangeReviews.clear(runId);
      rememberTerminalRun(runId);
      smokeEventTap?.(event);
      broadcastEvent(event);
    }
    releaseConversationRuns(activeRuns);
    activeRuns.clear();
    pendingUsageContexts.clear();
    antigravitySetup.runStateChanged();
    deviceSyncService?.notifyAgentRunning(false);
  }

  broadcastEvent(
    SystemEventEnvelopeSchema.parse(
      createEnvelope(
        "system.worker_restarting",
        { worker, reason, detectedAt: nowIso() },
        { id: createId("evt_restarting") }
      )
    ) as SystemEventEnvelope
  );
}

function handleWorkerRestarted(
  worker: UtilityWorkerName,
  reason: string
): void {
  broadcastEvent(
    SystemEventEnvelopeSchema.parse(
      createEnvelope(
        "system.worker_restarted",
        { worker, reason, restartedAt: nowIso() },
        { id: createId("evt_restarted") }
      )
    ) as SystemEventEnvelope
  );
}

const supervisor: UtilitySupervisor = new UtilitySupervisor({
  onUtilityEvent: handleUtilityEvent,
  onUnexpectedExit: handleUnexpectedExit,
  onWorkerRestarted: handleWorkerRestarted,
  onShutdownEvent: ({ pid, ...event }) =>
    shutdownDiagnostics.write("utility", {
      ...(pid === undefined ? {} : { workerPid: pid }),
      ...event
    }),
  internalCommandAllowlist: {
    core: AGENT_CORE_QUERY_COMMANDS
  },
  internalCommandAuthorize: (context) =>
    authorizeMainInternalCommand(context, activeRuns),
  internalCommandHandle: async (context) => {
    if (context.message.command.type === "agent.official_agent_resolve_proxy") {
      const { command } = context.message;
      try {
        const routes = await resolveOfficialAgentProxy(
          command.payload.wsUrl,
          cachedGeneralSettings.useNetworkProxy
        );
        return { status: "accepted", requestId: command.id, payload: routes };
      } catch (error) {
        return rejectedResult(
          command.id,
          "official_agent.proxy_resolution_failed",
          error instanceof Error ? error.message : "Proxy resolution failed."
        );
      }
    }
    const { command } = context.message;
    if (
      command.type === "officialAgent.refreshSessionToken" ||
      command.type === "officialAgent.issueSiteModelSession"
    ) {
      try {
        const ticketContext = {
          store: requireOfficialAgentStore(),
          tokenCache: officialAgentTokenCache,
          resolveSiteApiKey: resolveSiteOfficialApiKey,
          fetch: electronRemoteFetch,
          siteApiBaseUrl: resolveOfficialAgentSiteApiBaseUrl()
        };
        const ticket =
          command.type === "officialAgent.issueSiteModelSession"
            ? await resolveSiteModelSession(
                ticketContext,
                command.payload,
                command.payload.scope,
                !command.payload.renewal
              )
            : await resolveOfficialAgentSessionTicket(ticketContext, {
                hostId: command.payload.hostId,
                scope: command.payload.scope,
                forceRefresh: command.payload.forceRefresh ?? true
              });
        return {
          status: "accepted",
          requestId: context.message.command.id,
          payload: ticket
        };
      } catch (error) {
        return rejectedOfficialAgentCommand(context.message.command.id, error);
      }
    }
    return (
      (await handleTeamManagementCommand(
        context,
        activeRuns,
        requireAgentTeamConfigStore,
        (teamId) => {
          broadcastEvent(
            SystemEventEnvelopeSchema.parse(
              createEnvelope(
                "agentTeams.prompt_saved",
                { teamId },
                { id: createId("evt") }
              )
            )
          );
        },
        async () => teamModelChoices(await requireModelConfigStore().list())
      )) ??
      (await handlePresetManagementCommand(context, {
        activeRuns,
        teamSettings: () => requireAgentTeamConfigStore().list(),
        isDwPresetEnabled: async () =>
          (await requireGeneralSettingsStore().list()).settings
            .experimentalDwPreset === true,
        workspaceDirectory: async () =>
          (await requireWorkspaceDirectoryStore().list()).path,
        core: (coreCommand) =>
          supervisor.requestCommand("core", coreCommand, 60_000),
        changed: (presetId) => {
          broadcastEvent(
            SystemEventEnvelopeSchema.parse(
              createEnvelope(
                "externalControl.resource_changed",
                { domain: "preset", resourceId: presetId },
                { id: createId("evt_preset_management_changed") }
              )
            )
          );
        }
      })) ??
      handleBookIdentitySubmission(context, activeRuns, (command) =>
        supervisor.requestCommand("core", command, 60_000)
      )
    );
  }
});

function isMainWindowRendererReady(): boolean {
  return Boolean(
    mainWindow &&
    !mainWindow.isDestroyed() &&
    !mainWindow.webContents.isLoading()
  );
}

function syncMainWindowThrottling(window: BrowserWindow | undefined): void {
  if (!window || window.isDestroyed()) return;
  const keepAwake =
    cachedGeneralSettings.externalControlEnabled ||
    process.env.DEEPWRITE_SMOKE === "1" ||
    isTestEnvironment(app.isPackaged);
  window.webContents.setBackgroundThrottling(!keepAwake);
}

async function ensureMainWindowReady(): Promise<boolean> {
  if (quitting || shutdownComplete) return false;
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createMainWindow();
  }
  const window = mainWindow;
  if (!window || window.isDestroyed()) return false;
  if (!window.webContents.isLoading()) {
    return isMainWindowRendererReady();
  }
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.off("closed", finish);
      window.webContents.off("did-finish-load", finish);
      window.webContents.off("did-fail-load", finish);
      window.webContents.off("render-process-gone", finish);
      resolve();
    };
    const timer = setTimeout(finish, 15_000);
    timer.unref();
    window.once("closed", finish);
    window.webContents.once("did-finish-load", finish);
    window.webContents.once("did-fail-load", finish);
    window.webContents.once("render-process-gone", finish);
  });
  return !quitting && !shutdownComplete && isMainWindowRendererReady();
}

function attachWindowResources(window: BrowserWindow) {
  const windowWebContentsId = window.webContents.id;
  const cancelWindowMedia = () => {
    voiceService?.cancelOwner(windowWebContentsId);
    voiceTtsService?.cancelOwner(windowWebContentsId);
    imageService?.cancelOwner(windowWebContentsId);
    coverRenderService?.cancelOwner(windowWebContentsId);
    void dwPresetTestRegistry
      .cancelOwner(windowWebContentsId, (requestId) =>
        cancelDwPresetTestInAgent(supervisor, requestId)
      )
      .catch(() => undefined);
    void modelTestRegistry
      .cancelOwner(windowWebContentsId, async (requestId) => {
        const cancelCommand = CommandEnvelopeSchema.parse(
          createEnvelope(
            "agent.model_test_cancel",
            { requestId },
            { id: createId("cmd_agent_model_test_cancel") }
          )
        );
        const result = await supervisor.requestCommand(
          "agent",
          cancelCommand,
          5_000
        );
        return result.status === "accepted"
          ? Boolean(
              (result.payload as { cancelled?: unknown } | undefined)?.cancelled
            )
          : false;
      })
      .catch(() => undefined);
  };
  window.webContents.on("did-start-loading", cancelWindowMedia);
  window.webContents.on("render-process-gone", cancelWindowMedia);
  window.once("closed", () => {
    cancelWindowMedia();
    rendererStateFlush.reset(windowWebContentsId);
    void disposeConversationExports({
      supervisor,
      dialog,
      getMainWindow: requireMainWindow,
      senderWebContentsId: windowWebContentsId
    });
    continuationImportPreviews.clearForWebContents(windowWebContentsId);
    libraryPackagePreviews.clearForWebContents(windowWebContentsId);
    legacySyncPreviews.clearForWebContents(windowWebContentsId);
    localBackupController.clearForWebContents(windowWebContentsId);
    bookShareController.clearForWebContents(windowWebContentsId);
  });
}

function createMainWindow(): BrowserWindow {
  const window = createDesktopWindow(cachedAppearanceSettings, {
    log: desktopStartup.log,
    fail: (error) => desktopStartup.fail(error, "window")
  });
  syncMainWindowThrottling(window);
  const windowWebContentsId = window.webContents.id;
  const windowId = window.id;
  installVoicePermissions(window, (contents) =>
    trustedWindows.hasContents(contents)
  );
  trustedWindows.register(window, "main");
  attachWindowResources(window);
  windowUnresponsiveGuard.attach(window);
  window.webContents.on("render-process-gone", () => {
    closeGuard.dismissPrompt();
    rendererStateFlush.markUnresponsive(windowWebContentsId, "process_gone");
    externalControl.failPendingWindowRequests(
      "external.not_ready",
      "DeepWrite 窗口渲染进程意外退出。请稍后重试或调用 restart_app 重启软件。"
    );
  });
  window.webContents.once("did-finish-load", () => {
    void announceReady(window).catch((error: unknown) => {
      desktopStartup.log.write("utilities.health.failed", { error });
    });
  });
  window.on("close", (event) => {
    if (cachedGeneralSettings.showInMenuBar && !quitting && !shutdownComplete) {
      event.preventDefault();
      window.hide();
    } else if (!shutdownComplete && detachedWindows.list().length) {
      event.preventDefault();
      if (!quitting) beginGracefulShutdown();
    }
  });
  const closeGuard = guardConversationWindowClose(window, {
    skip: () =>
      shutdownComplete ||
      detachedWindows.list().length > 0 ||
      (!quitting && cachedGeneralSettings.showInMenuBar),
    flush: () => flushWindowState(window),
    log: (event, details) =>
      shutdownDiagnostics.writeWindowClose(event, { windowId, ...details }),
    canForceClose: (error) => isForceCloseEligible(window, error),
    confirmForceClose: async (kind, signal) =>
      (await showWindowRecoveryPrompt(window, signal, {
        title: nativeText(
          kind === "pending" ? "pendingForceCloseTitle" : "forceCloseTitle"
        ),
        detail: nativeText(
          kind === "pending" ? "pendingForceCloseDetail" : "forceCloseDetail"
        ),
        buttons: [nativeText("keepWaiting"), nativeText("forceCloseConfirm")]
      })) === 1,
    onError: (error) => {
      if (!window.isDestroyed()) revealMainWindow(window);
      if (
        !(error instanceof RendererCloseCancelled) &&
        !(error instanceof WindowCloseVetoed)
      )
        console.warn("DeepWrite window close was canceled:", error);
    }
  });
  windowCloseGuards.set(window, closeGuard);
  window.on("responsive", closeGuard.dismissPrompt);
  window.webContents.on("did-navigate", () => {
    closeGuard.navigated();
    shutdownDiagnostics.writeWindowClose("renderer.flush.reset", {
      senderId: windowWebContentsId,
      reason: "navigated"
    });
    rendererStateFlush.reset(windowWebContentsId);
  });
  window.on("closed", () => {
    if (mainWindow === window) {
      externalControl.failPendingWindowRequests(
        "external.not_ready",
        "DeepWrite 窗口已关闭。请稍后重试。"
      );
      mainWindow = undefined;
    }
  });
  return window;
}

function showMainWindow(): void {
  if (quitting || shutdownComplete) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createMainWindow();
    return;
  }
  revealMainWindow(mainWindow);
}

function revealMainWindow(window: BrowserWindow): void {
  if (window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  if (!window.isVisible()) window.show();
  window.focus();
}

function syncApplicationMenu(): void {
  Menu.setApplicationMenu(
    process.platform === "darwin"
      ? Menu.buildFromTemplate([
          {
            label: app.name,
            submenu: [
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit", label: `${nativeText("quit")} ${app.name}` }
            ]
          },
          { role: "fileMenu", submenu: [{ role: "close" }] },
          { role: "editMenu" },
          {
            label: nativeText("view"),
            submenu: (
              [
                ["dw-preset-workbench", "dwPresets"],
                ["agent-teams", "agentTeams"],
                ["moreFeatures", "moreFeatures"]
              ] as const
            ).map(([id, label]) => ({
              label: nativeText(label),
              type: "checkbox" as const,
              checked:
                id === "moreFeatures"
                  ? cachedGeneralSettings.sidebarVisibility.moreFeatures
                  : cachedGeneralSettings.moreFeatures.some(
                      (entry) => entry.id === id && entry.visible
                    ),
              click: () => {
                if (mainWindow && !mainWindow.isDestroyed())
                  detachedIpc.send(mainWindow, {
                    type: "sidebar.toggle",
                    id
                  });
              }
            }))
          },
          { role: "windowMenu" }
        ])
      : null
  );
}

function destroyMenuBarTray(): void {
  menuBarTray?.destroy();
  menuBarTray = undefined;
}

function syncMenuBarTray(): void {
  if (!cachedGeneralSettings.showInMenuBar) {
    destroyMenuBarTray();
    return;
  }
  if (!menuBarTray || menuBarTray.isDestroyed()) {
    const rendererIconPath = join(__dirname, "../renderer/app-icon.png");
    const buildIconPath = join(__dirname, "../../build/icon.png");
    const sourceIcon = existsSync(rendererIconPath)
      ? rendererIconPath
      : buildIconPath;
    let trayIcon = nativeImage.createFromPath(sourceIcon);
    if (process.platform === "darwin" && !trayIcon.isEmpty()) {
      trayIcon = trayIcon.resize({ width: 18, height: 18 });
      trayIcon.setTemplateImage(true);
    }
    menuBarTray = new Tray(trayIcon);
    menuBarTray.setToolTip("DeepWrite");
    menuBarTray.on("click", showMainWindow);
  }
  menuBarTray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: nativeText("showApp"),
        click: showMainWindow
      },
      { type: "separator" },
      {
        label: nativeText("quit"),
        click: () => beginGracefulShutdown({ entry: "tray" })
      }
    ])
  );
}

/** How an MCP client starts the bridge on this install. */
function bridgeConnection() {
  return {
    command: process.env.APPIMAGE ?? process.execPath,
    args: [
      fileURLToPath(
        new URL("./extras/external-control/bridge-entry.js", import.meta.url)
      )
    ]
  };
}

/** Sends a command through the window's route, as if the window had sent it. */
async function routeExternalCommand(
  command: CommandEnvelope
): Promise<CommandResult> {
  if (quitting || shutdownComplete)
    return rejectedResult(
      command.id,
      "ipc.window_unavailable",
      "DeepWrite is quitting."
    );
  if (!mainWindow || mainWindow.isDestroyed()) await ensureMainWindowReady();
  if (quitting || shutdownComplete)
    return rejectedResult(
      command.id,
      "ipc.window_unavailable",
      "DeepWrite is quitting."
    );
  const webContents =
    mainWindow && !mainWindow.isDestroyed()
      ? mainWindow.webContents
      : undefined;
  if (!webContents || !commandRoute) {
    return rejectedResult(command.id, "ipc.window_unavailable", "No window.");
  }
  return commandRoute(
    {
      sender: webContents,
      senderFrame: webContents.mainFrame
    } as Electron.IpcMainInvokeEvent,
    command
  );
}

function handleCommandChannel(channel: string, route: CommandRoute): void {
  commandRoute = route;
  ipcMain.handle(channel, async (event, raw: unknown) => {
    const result = await route(event, raw);
    if (
      result.status === "accepted" &&
      raw &&
      typeof raw === "object" &&
      "type" in raw &&
      /^(?:catalog|long|mystery|agentTeams|dwPreset|generalSettings)\.(?:save|create|update|delete|remove|write|set|apply|mutate|commit|resolve|reorder|install|restore|duplicate|rename|move|import|open|unregister)/u.test(
        String(raw.type)
      )
    ) {
      virtualDirectory?.reconcile();
      deviceSyncService?.notifyLocalChange();
    }
    return result;
  });
}

function syncGeneralSettings(settings: GeneralSettings): void {
  const shouldRestartAgent =
    utilitiesStarted &&
    cachedGeneralSettings.useNetworkProxy !== settings.useNetworkProxy;
  cachedGeneralSettings = settings;
  // Startup connects after the window step, once Core can answer tools.
  if (mainWindow) void externalControl.sync(settings.externalControlEnabled);
  syncMainWindowThrottling(mainWindow);
  setNativeLanguage(settings.language, app.getLocale());
  syncApplicationMenu();
  syncMenuBarTray();
  applyNetworkProxyPreference(settings.useNetworkProxy);
  antigravitySetup.setUseSystemProxy(
    settings.experimentalAntigravitySystemProxy
  );
  antigravitySetup.setEnabled(settings.experimentalAntigravity);
  if (shouldRestartAgent) {
    void waitForNetworkProxyPreference()
      .catch(() => undefined)
      .then(() => {
        if (!quitting && !shutdownComplete)
          return supervisor.restartWorker("agent", "network-proxy-preference");
        return undefined;
      });
  }
}

function safeErrorDetails(error: unknown): Record<string, unknown> {
  return { kind: error instanceof Error ? error.name : "unknown" };
}

function extractCommandRequestId(rawCommand: unknown): string {
  if (
    rawCommand &&
    typeof rawCommand === "object" &&
    "id" in rawCommand &&
    typeof (rawCommand as { id: unknown }).id === "string"
  ) {
    const requestId = (rawCommand as { id: string }).id.trim();
    if (requestId) {
      return requestId;
    }
  }
  return "unknown";
}

function summarizeCommandValidationIssues(
  issues: readonly { path: PropertyKey[]; message: string }[]
): Record<string, unknown> {
  const preview = issues.slice(0, 3).map((issue) => ({
    path: issue.path.map(String).join(".") || "(root)",
    message: issue.message
  }));
  return {
    issueCount: issues.length,
    issues: preview
  };
}

function requireModelConfigStore(): ModelConfigStore {
  if (!modelConfigStore) {
    throw new Error("模型配置存储尚未初始化。");
  }
  return modelConfigStore;
}

function requireOfficialAgentStore(): OfficialAgentStore {
  const storeDir = configurationPath || app.getPath("userData");
  if (!officialAgentStore || officialAgentStoreDir !== storeDir) {
    unsubscribeOfficialAgentStore?.();
    officialAgentStore = new OfficialAgentStore(storeDir);
    officialAgentStoreDir = storeDir;
    unsubscribeOfficialAgentStore = officialAgentStore.onChange((state) => {
      broadcastEvent(
        SystemEventEnvelopeSchema.parse(
          createEnvelope("officialAgent.stateChanged", state, {
            id: createId("evt_official_agent_state")
          })
        )
      );
    });
  }
  return officialAgentStore;
}

function requireModelUsageStore(): ModelUsageStore {
  if (!modelUsageStore) {
    throw new Error("模型用量存储尚未初始化。");
  }
  return modelUsageStore;
}

function requireWorkspaceAgentConfigStore(): WorkspaceAgentConfigStore {
  if (!workspaceAgentConfigStore) {
    throw new Error("创作空间智能体设置存储尚未初始化。");
  }
  return workspaceAgentConfigStore;
}

function requireMainWindow(): BrowserWindow {
  if (!mainWindow || mainWindow.isDestroyed()) {
    throw new Error("DeepWrite 主窗口尚未初始化。");
  }
  return mainWindow;
}

/** The book is already gone, so a leftover binding must not fail the delete. */
async function forgetBookTeamBinding(bookId: string): Promise<void> {
  try {
    await requireAgentTeamConfigStore().removeBookBinding(bookId);
  } catch (error: unknown) {
    console.warn("DeepWrite could not clear a book's team binding:", error);
  }
}

function requireAgentTeamConfigStore(): AgentTeamConfigStore {
  if (!agentTeamConfigStore) {
    throw new Error("智能体团队设置存储尚未初始化。");
  }
  return agentTeamConfigStore;
}

function requireLibraryAgentConfigStore(): LibraryAgentConfigStore {
  if (!libraryAgentConfigStore) {
    throw new Error("资料库智能体设置存储尚未初始化。");
  }
  return libraryAgentConfigStore;
}

function requireLongAgentConfigStore(): LongAgentConfigStore {
  if (!longAgentConfigStore) {
    throw new Error("长篇智能体设置存储尚未初始化。");
  }
  return longAgentConfigStore;
}

function requireWeMediaAgentConfigStore(): WeMediaAgentConfigStore {
  if (!wemediaAgentConfigStore) {
    throw new Error("自媒体智能体设置存储尚未初始化。");
  }
  return wemediaAgentConfigStore;
}
function requireAcademicAgentConfigStore(): AcademicAgentConfigStore {
  if (!academicAgentConfigStore) {
    throw new Error("学术智能体设置存储尚未初始化。");
  }
  return academicAgentConfigStore;
}

function requireMysteryAgentConfigStore(): MysteryAgentConfigStore {
  if (!mysteryAgentConfigStore) {
    throw new Error("剧本杀智能体设置存储尚未初始化。");
  }
  return mysteryAgentConfigStore;
}

function requireWorkspaceDirectoryStore(): WorkspaceDirectoryStore {
  if (!workspaceDirectoryStore) {
    throw new Error("工作目录配置存储尚未初始化。");
  }
  return workspaceDirectoryStore;
}

function requireAppearanceService(): AppearanceService {
  if (!appearanceService) {
    throw new Error("外观设置服务尚未初始化。");
  }
  return appearanceService;
}

/** Search never blocks a run: before the service is ready there is simply no search. */
async function resolveWebSearch() {
  return webSearchService?.resolveRuntime();
}

/** Agents only read saved boards; without any there is no tool. */
async function resolveRankRadarRoot() {
  return rankRadarService?.savedRoot();
}

function requireGeneralSettingsStore(): GeneralSettingsStore {
  if (!generalSettingsStore) {
    throw new Error("常规设置存储尚未初始化。");
  }
  return generalSettingsStore;
}

function syncNativeAppearanceChrome(settings: AppearanceSettings): void {
  cachedAppearanceSettings = settings;
  applyNativeAppearanceChrome(settings);
  if (!nativeAppearanceListenerBound) {
    nativeAppearanceListenerBound = true;
    nativeTheme.on("updated", () => {
      if (cachedAppearanceSettings.mode === "system") {
        applyNativeAppearanceChrome(cachedAppearanceSettings);
      }
    });
  }
}

async function loadAndSyncNativeAppearanceChrome(): Promise<void> {
  try {
    const snapshot = await requireAppearanceService().list();
    syncNativeAppearanceChrome(snapshot.settings);
  } catch (error) {
    desktopStartup.log.write("appearance.fallback", { error });
    syncNativeAppearanceChrome(createDefaultAppearanceSettings());
  }
}

async function chooseWorkspaceDirectory(): Promise<ReturnType<
  typeof WorkspaceDirectorySettingsSchema.parse
> | null> {
  const current = await requireWorkspaceDirectoryStore().list();
  const selection = await dialog.showOpenDialog(requireMainWindow(), {
    title: nativeText("chooseWorkspace"),
    defaultPath: current.path ?? app.getPath("documents"),
    properties: ["openDirectory", "createDirectory"]
  });
  const selectedDirectory = selection.filePaths[0];
  if (selection.canceled || !selectedDirectory) {
    return null;
  }
  return WorkspaceDirectorySettingsSchema.parse(
    await requireWorkspaceDirectoryStore().save(selectedDirectory)
  );
}

async function resolveWorkspaceDirectory(
  canChoose: boolean
): Promise<string | null> {
  const current = await requireWorkspaceDirectoryStore().list();
  if (current.path) {
    return current.path;
  }
  return canChoose ? ((await chooseWorkspaceDirectory())?.path ?? null) : null;
}

function registerIpc(): void {
  detachedIpc.register(
    detachedWindows,
    readyMainWindow,
    revealMainWindow,
    () => quitting || shutdownComplete
  );
  const resolveDialogWindow = (event: Electron.IpcMainInvokeEvent) =>
    trustedWindows.resolve(event)?.window;

  const requireUpdateService = (
    event: Electron.IpcMainInvokeEvent
  ): UpdateService => {
    if (!trustedWindows.isTrustedSender(event, "main-only")) {
      throw new Error(
        "IPC update request sender is not the active DeepWrite window."
      );
    }
    if (!updateService) throw new Error("更新服务尚未初始化。");
    return updateService;
  };
  ipcMain.handle(UPDATE_GET_STATE_CHANNEL, (event): UpdateState =>
    requireUpdateService(event).getState()
  );
  ipcMain.handle(UPDATE_CHECK_CHANNEL, (event): Promise<UpdateState> =>
    requireUpdateService(event).check()
  );
  ipcMain.handle(UPDATE_DOWNLOAD_CHANNEL, (event): Promise<UpdateState> =>
    requireUpdateService(event).download()
  );
  ipcMain.handle(UPDATE_INSTALL_CHANNEL, (event): Promise<void> =>
    requireUpdateService(event).install()
  );
  const requireAppAlertStore = (
    event: Electron.IpcMainInvokeEvent
  ): AppAlertStore => {
    if (!trustedWindows.isTrustedSender(event)) {
      throw new Error(
        "IPC app alert request sender is not the active DeepWrite window."
      );
    }
    if (!appAlertStore) throw new Error("提醒服务尚未初始化。");
    return appAlertStore;
  };
  ipcMain.handle(
    APP_ALERT_GET_CHANNEL,
    async (event): Promise<AppAlertSnapshot> =>
      AppAlertSnapshotSchema.parse(
        await requireAppAlertStore(event).getSnapshot()
      )
  );
  ipcMain.handle(
    APP_ALERT_ACKNOWLEDGE_DESKTOP_CHANNEL,
    async (event, rawRevision: unknown): Promise<void> => {
      const revision = AppAlertDesktopRevisionSchema.parse(rawRevision);
      await requireAppAlertStore(event).acknowledgeDesktop(revision);
    }
  );

  registerMarketplaceIpc({
    getMainWindow: resolveDialogWindow,
    getMarketplaceClient: () => marketplaceClient
  });
  registerAgentTeamMarketplaceIpc(
    () => agentTeamMarketplaceClient,
    resolveDialogWindow
  );
  registerPlazaIpc(() => plazaClient, resolveDialogWindow);
  registerFeedbackIpc(() => feedbackClient, resolveDialogWindow);
  registerRankRadarIpc(() => rankRadarService, resolveDialogWindow);

  registerDeviceSyncIpc(
    () => deviceSyncService,
    resolveDialogWindow,
    () => activeRuns.size > 0
  );
  registerCloudBackupIpc(() => cloudBackupService, resolveDialogWindow);

  handleCommandChannel(
    IPC_COMMAND_CHANNEL,
    async (event, rawCommand: unknown): Promise<CommandResult> => {
      const requestId = extractCommandRequestId(rawCommand);
      const owner = trustedWindows.resolve(event);
      if (!owner) {
        return rejectedResult(
          requestId,
          "ipc.untrusted_sender",
          "IPC command sender is not the active DeepWrite window."
        );
      }
      const parsed = CommandEnvelopeSchema.safeParse(rawCommand);
      if (!parsed.success) {
        if (
          parsed.error.issues.some(
            (issue) => issue.message === "MANUAL_REVISION_UNSUPPORTED_TARGET"
          )
        ) {
          return rejectedResult(
            requestId,
            "MANUAL_REVISION_UNSUPPORTED_TARGET",
            "当前文档不支持手搓修改记录。"
          );
        }
        if (
          rawCommand &&
          typeof rawCommand === "object" &&
          "type" in rawCommand &&
          rawCommand.type === "antigravity.account.import"
        ) {
          return rejectedResult(
            requestId,
            "antigravity.invalid_token",
            "Refresh Token 格式无效。"
          );
        }
        if (
          rawCommand &&
          typeof rawCommand === "object" &&
          "type" in rawCommand &&
          rawCommand.type === "antigravity.login.submit"
        ) {
          return rejectedResult(
            requestId,
            "antigravity.login_invalid_code",
            "授权码或回调地址无效，请检查后重试。"
          );
        }
        const details = summarizeCommandValidationIssues(parsed.error.issues);
        const firstIssue = Array.isArray(details.issues)
          ? (details.issues[0] as
              { path?: string; message?: string } | undefined)
          : undefined;
        const issueHint =
          firstIssue?.path && firstIssue.message
            ? ` (${firstIssue.path}: ${firstIssue.message})`
            : "";
        console.error(
          `DeepWrite IPC rejected invalid command ${requestId}:`,
          details
        );
        return rejectedResult(
          requestId,
          "ipc.invalid_command",
          `Command envelope failed schema validation.${issueHint}`,
          details
        );
      }

      const dialogWindow = owner.window;
      const requireSelectedWorkspaceDirectory = () =>
        resolveWorkspaceDirectory(owner.role === "main");
      const input = parsed.data;
      if (
        owner.role !== "main" &&
        (/^(externalControl|externalRelay|storageSettings|localBackup|localAgent|antigravity|virtualDirectory)\./u.test(
          input.type
        ) ||
          isOfficialMcpCommand(input) ||
          (input.type.startsWith("workspaceDirectory.") &&
            input.type !== "workspaceDirectory.list") ||
          (input.type === "generalSettings.save" &&
            (input.payload.externalControlEnabled !==
              cachedGeneralSettings.externalControlEnabled ||
              input.payload.permissionMode !==
                cachedGeneralSettings.permissionMode)) ||
          (input.type === "appearance.save" &&
            input.payload.captureCurrentWindowSize))
      )
        return rejectedResult(
          requestId,
          "ipc.forbidden",
          "Main window required."
        );
      if (
        isForbiddenRendererCommand(parsed.data.type) ||
        parsed.data.type.startsWith("core.official_agent_") ||
        parsed.data.type.startsWith("agent.official_agent_")
      ) {
        return rejectedResult(
          parsed.data.id,
          "ipc.forbidden_internal_command",
          "Renderer cannot invoke internal commands."
        );
      }

      const command = filterVersionOrigin(
        parsed.data,
        cachedGeneralSettings.versionHistoryEnabled
      );
      if (command.type === "localAgent.setup") {
        if (event.senderFrame !== event.sender.mainFrame)
          return rejectedResult(
            command.id,
            "ipc.forbidden",
            "Main frame required."
          );
        const { provider, action } = command.payload;
        try {
          return {
            status: "accepted",
            requestId: command.id,
            payload: await localAgent[provider].setup(action)
          };
        } catch (error) {
          if (error instanceof PiSetupError)
            return rejectedResult(
              command.id,
              "local_agent." + error.reason,
              error.message
            );
          return rejectedResult(
            command.id,
            "local_agent.busy",
            "Local agent setup unavailable. Please retry after the current run."
          );
        }
      }
      if (command.type === "localAgent.account") {
        if (event.senderFrame !== event.sender.mainFrame)
          return rejectedResult(
            command.id,
            "ipc.forbidden",
            "Main frame required."
          );
        const { provider, action, id } = command.payload;
        try {
          return {
            status: "accepted",
            requestId: command.id,
            payload: await localAgent[provider].account(action, id)
          };
        } catch {
          return rejectedResult(
            command.id,
            "local_agent.busy",
            "Local agent account management unavailable. Please retry after the current run."
          );
        }
      }
      if (
        (command.type === "antigravity.prepareWork" ||
          command.type === "antigravity.applyMappingWriteback") &&
        mappedWorkBusy(activeRuns, command.payload.workId)
      )
        return rejectedResult(
          command.id,
          "antigravity.work_busy",
          "请等待作品的智能体运行结束后再操作。"
        );
      if (command.type.startsWith("antigravity.")) {
        const result = await handleAntigravitySetupCommand(
          {
            setup: antigravitySetup,
            request: supervisor.requestCommand.bind(supervisor),
            requireWorkspaceAgentConfigStore,
            requireLongAgentConfigStore,
            requireWeMediaAgentConfigStore,
            requireAcademicAgentConfigStore,
            requireMysteryAgentConfigStore,
            mainFrame: event.senderFrame === event.sender.mainFrame,
            verificationAllowed: isTestEnvironment(app.isPackaged),
            runForVerification: externalControl.runForVerification
          },
          command
        );
        if (result) return result;
      }
      if (command.type.startsWith("officialAgent.")) {
        const result = await handleOfficialAgentCommands(
          {
            store: requireOfficialAgentStore(),
            tokenCache: officialAgentTokenCache,
            resolveSiteApiKey: resolveSiteOfficialApiKey,
            request: supervisor.requestCommand.bind(supervisor),
            broadcastEvent,
            activeRuns,
            requireWorkspaceAgentConfigStore,
            requireLongAgentConfigStore,
            requireWeMediaAgentConfigStore,
            requireAcademicAgentConfigStore,
            requireMysteryAgentConfigStore,
            debouncedSync: officialAgentDebouncedSync,
            fetch: electronRemoteFetch,
            siteApiBaseUrl: resolveOfficialAgentSiteApiBaseUrl(),
            mainFrame: event.senderFrame === event.sender.mainFrame,
            warn: (message, error) => console.warn(message, error)
          },
          command
        );
        if (result) return result;
      }
      if (command.type.startsWith("workGraphs.")) {
        if (event.senderFrame !== event.sender.mainFrame)
          return rejectedResult(
            command.id,
            "work_graph.untrusted_frame",
            "Graph commands require the main frame."
          );
        const result = await handleWorkGraphCommands(supervisor, command);
        if (result) return result;
      }
      const versionResult = await handleDocumentVersionCommands(
        {
          supervisor,
          activeRuns,
          versionHistoryEnabled: cachedGeneralSettings.versionHistoryEnabled
        },
        command
      );
      if (versionResult) return versionResult;
      const manualRevisionResult = await handleManualRevisionCommands(
        {
          supervisor,
          dialog,
          window: BrowserWindow.fromWebContents(event.sender) ?? mainWindow,
          documentsPath: app.getPath("documents"),
          userDataPath: app.getPath("userData"),
          watcher: manualRevisionWatcher,
          broadcastResourceChanged: (change) =>
            broadcastEvent(
              SystemEventEnvelopeSchema.parse(
                createEnvelope("externalControl.resource_changed", change, {
                  id: createId("evt_manual_revision_changed")
                })
              )
            )
        },
        command
      );
      if (manualRevisionResult) return manualRevisionResult;
      if (
        command.type.startsWith("imageModels.") ||
        command.type.startsWith("bookIdentity.")
      ) {
        if (event.senderFrame !== event.sender.mainFrame)
          return rejectedResult(
            command.id,
            "image.untrusted_frame",
            "图片与设计操作仅允许从应用主界面发起。"
          );
        if (imageService && command.type.startsWith("imageModels.")) {
          const result = await handleImageCommands(
            command,
            imageService,
            event.sender.id
          );
          if (result) return result;
        }
        if (coverRenderService && command.type.startsWith("bookIdentity.")) {
          const result = await handleBookIdentityCommands(
            command,
            (coreCommand) => supervisor.requestCommand("core", coreCommand, 0),
            coverRenderService,
            event.sender.id
          );
          if (result) return result;
        }
      }
      if (command.type.startsWith("webSearch.")) {
        if (event.senderFrame !== event.sender.mainFrame)
          return rejectedResult(
            command.id,
            "web_search.untrusted_frame",
            "联网搜索配置仅允许从应用主界面操作。"
          );
        if (webSearchService) {
          const result = await handleWebSearchCommands(
            command,
            webSearchService
          );
          if (result) return result;
        }
      }
      if (
        command.type.startsWith("storageSettings.") &&
        storageSettingsService
      ) {
        if (event.senderFrame !== event.sender.mainFrame) {
          return rejectedResult(
            command.id,
            "storage_settings.untrusted_frame",
            "存储操作仅允许从应用主界面发起。"
          );
        }
        const result = await handleStorageSettingsCommands(
          command,
          storageSettingsService
        );
        if (result) return result;
      }
      const localBackupResult = await localBackupController.handleCommand(
        {
          supervisor,
          window: dialogWindow,
          dialog,
          documentsPath: app.getPath("documents"),
          appVersion: app.getVersion(),
          platform: process.platform,
          isTestEnvironment: isTestEnvironment(app.isPackaged),
          webContentsId: event.sender.id,
          isMainFrame: event.senderFrame === event.sender.mainFrame,
          isAppBusy: () =>
            quitting ||
            activeRuns.size > 0 ||
            pendingUsageContexts.size > 0 ||
            Boolean(storageSettingsService?.busy) ||
            bookShareController.isBusy(),
          flushRenderer: () => flushWindowState(mainWindow),
          workspaceDirectory: async () =>
            (await requireWorkspaceDirectoryStore().list()).path,
          requireSelectedWorkspaceDirectory,
          showItemInFolder: (fullPath) => shell.showItemInFolder(fullPath),
          broadcastResourceChanged: (change) =>
            broadcastEvent(
              SystemEventEnvelopeSchema.parse(
                createEnvelope("externalControl.resource_changed", change, {
                  id: createId("evt_local_backup_changed")
                })
              )
            ),
          userData: {
            configurationPath: configurationPath || app.getPath("userData"),
            userDataPath: app.getPath("userData"),
            agentTeamConfigStore: requireAgentTeamConfigStore(),
            modelConfigStore: requireModelConfigStore(),
            generalSettingsStore: requireGeneralSettingsStore(),
            appearanceService: requireAppearanceService(),
            modelUsageStore: requireModelUsageStore(),
            onGeneralSettingsChanged: (settings) =>
              syncGeneralSettings(settings)
          }
        },
        command
      );
      if (localBackupResult) return localBackupResult;
      const bookShareResult = await bookShareController.handleCommand(
        {
          supervisor,
          agentTeamConfigStore: requireAgentTeamConfigStore(),
          window: dialogWindow,
          dialog,
          documentsPath: app.getPath("documents"),
          appVersion: app.getVersion(),
          platform: process.platform,
          isTestEnvironment: isTestEnvironment(app.isPackaged),
          webContentsId: event.sender.id,
          isMainFrame: event.senderFrame === event.sender.mainFrame,
          isAppBusy: () =>
            quitting ||
            activeRuns.size > 0 ||
            pendingUsageContexts.size > 0 ||
            Boolean(storageSettingsService?.busy) ||
            localBackupController.isBusy(),
          flushRenderer: () => flushWindowState(mainWindow),
          workspaceDirectory: async () =>
            (await requireWorkspaceDirectoryStore().list()).path,
          requireSelectedWorkspaceDirectory,
          showItemInFolder: (fullPath) => shell.showItemInFolder(fullPath),
          broadcastResourceChanged: (change) =>
            broadcastEvent(
              SystemEventEnvelopeSchema.parse(
                createEnvelope("externalControl.resource_changed", change, {
                  id: createId("evt_book_share_changed")
                })
              )
            )
        },
        command
      );
      if (bookShareResult) return bookShareResult;
      if (command.type.startsWith("voice.") && voiceService) {
        if (event.senderFrame !== event.sender.mainFrame) {
          return rejectedResult(
            command.id,
            "voice.untrusted_frame",
            "语音操作仅允许从应用主界面发起。"
          );
        }
        if (!voiceTtsService) {
          return rejectedResult(
            command.id,
            "voice.not_ready",
            "朗读服务尚未准备完成，请稍后重试。"
          );
        }
        const result = await handleVoiceCommands(
          command,
          voiceService,
          voiceTtsService,
          event.sender.id,
          process.env.DEEPWRITE_SMOKE === "1"
            ? async () => true
            : requestVoiceMicrophoneAccess
        );
        if (result) return result;
      }
      if (
        command.type === "externalRelay.settings" ||
        isOfficialMcpCommand(command)
      ) {
        if (event.senderFrame !== event.sender.mainFrame)
          return rejectedResult(
            command.id,
            "ipc.untrusted_sender",
            "Access denied."
          );
        if (isOfficialMcpCommand(command))
          return handleOfficialMcpCommand(command, officialMcp);
        try {
          return {
            status: "accepted",
            requestId: command.id,
            payload: await externalRelay.settings(command.payload)
          };
        } catch {
          return rejectedResult(
            command.id,
            "externalRelay.unavailable",
            "External relay request failed."
          );
        }
      }
      if (isVirtualDirectoryCommand(command))
        return handleVirtualDirectoryCommand(directoryService(), command);
      const externalSettingsResult =
        await externalControl.handleSettingsCommand(command);
      if (externalSettingsResult) return externalSettingsResult;
      if (command.type === "externalControl.window_response") {
        externalControl.resolveWindowResponse(command.payload);
        return {
          status: "accepted",
          requestId: command.id,
          payload: { ok: true }
        };
      }
      if (command.type === "system.health") {
        return {
          status: "accepted",
          requestId: command.id,
          payload: SystemHealthPayloadSchema.parse(
            await supervisor.collectHealth()
          )
        };
      }

      if (
        command.type === "bookImages.pick" ||
        command.type === "bookImages.importBuffers"
      ) {
        if (event.senderFrame !== event.sender.mainFrame)
          return rejectedResult(
            command.id,
            "image.untrusted_frame",
            "图片操作仅允许从应用主界面发起。"
          );
        try {
          return {
            status: "accepted",
            requestId: command.id,
            payload: BookImagesPickResultSchema.parse(
              command.type === "bookImages.importBuffers"
                ? await importBookImageBuffers(command.payload, (coreCommand) =>
                    supervisor.requestCommand("core", coreCommand, 0)
                  )
                : await pickBookImages(
                    dialogWindow,
                    command.payload,
                    (coreCommand) =>
                      supervisor.requestCommand("core", coreCommand, 0)
                  )
            )
          };
        } catch (error) {
          return rejectedResult(
            command.id,
            error instanceof BookImageError
              ? error.code
              : "book_image.write_failed",
            error instanceof Error ? error.message : "图片写入失败。"
          );
        }
      }

      if (
        command.type === "manuscript.exportShort" ||
        command.type === "manuscript.exportLong" ||
        command.type === "manuscript.exportAcademic"
      ) {
        const loader = createBookImageExportLoader((coreCommand) =>
          supervisor.requestCommand("core", coreCommand, 0)
        );
        const fallbackMessage =
          command.type === "manuscript.exportShort"
            ? "导出正文失败。"
            : command.type === "manuscript.exportLong"
              ? "导出长篇失败。"
              : "导出学术稿件失败。";
        try {
          const payload =
            command.type === "manuscript.exportShort"
              ? ExportShortManuscriptResultSchema.parse(
                  await exportShortManuscript(
                    dialogWindow,
                    command.payload,
                    loader
                  )
                )
              : command.type === "manuscript.exportLong"
                ? ExportLongManuscriptResultSchema.parse(
                    await exportLongManuscript(
                      dialogWindow,
                      command.payload,
                      loader
                    )
                  )
                : ExportAcademicManuscriptResultSchema.parse(
                    await exportAcademicManuscript(
                      dialogWindow,
                      command.payload,
                      loader
                    )
                  );
          return {
            status: "accepted",
            requestId: command.id,
            payload
          };
        } catch (error: unknown) {
          return rejectedResult(
            command.id,
            error instanceof BookImageError
              ? error.code
              : "manuscript.export_failed",
            error instanceof Error ? error.message : fallbackMessage,
            safeErrorDetails(error)
          );
        }
      }

      if (command.type === "workspaceDirectory.list") {
        try {
          return {
            status: "accepted",
            requestId: command.id,
            payload: WorkspaceDirectorySettingsSchema.parse(
              await requireWorkspaceDirectoryStore().list()
            )
          };
        } catch (error: unknown) {
          return rejectedResult(
            command.id,
            "workspace_directory.list_failed",
            error instanceof Error ? error.message : "加载工作目录失败。",
            safeErrorDetails(error)
          );
        }
      }

      if (command.type === "workspaceDirectory.choose") {
        try {
          return {
            status: "accepted",
            requestId: command.id,
            payload: await chooseWorkspaceDirectory()
          };
        } catch (error: unknown) {
          return rejectedResult(
            command.id,
            "workspace_directory.choose_failed",
            error instanceof Error ? error.message : "切换工作目录失败。",
            safeErrorDetails(error)
          );
        }
      }

      const appearanceCommandResult = await handleAppearanceCommands(
        {
          dialog,
          getMainWindow: () => dialogWindow,
          requireAppearanceService,
          syncNativeAppearanceChrome
        },
        command
      );
      if (appearanceCommandResult) {
        if (
          command.type === "appearance.save" &&
          appearanceCommandResult.status === "accepted"
        )
          detachedIpc.broadcast(
            { type: "appearance.changed", settings: cachedAppearanceSettings },
            event.sender
          );
        return appearanceCommandResult;
      }

      const extrasAgentResult = await handleExtras(command, dialogWindow);
      if (extrasAgentResult) return extrasAgentResult;

      if (command.type === "generalSettings.list") {
        try {
          const snapshot = GeneralSettingsSnapshotSchema.parse(
            await requireGeneralSettingsStore().list()
          );
          syncGeneralSettings(snapshot.settings);
          return {
            status: "accepted",
            requestId: command.id,
            payload: snapshot
          };
        } catch (error: unknown) {
          return rejectedResult(
            command.id,
            "general_settings.list_failed",
            error instanceof Error ? error.message : "加载常规设置失败。",
            safeErrorDetails(error)
          );
        }
      }

      if (command.type === "generalSettings.save") {
        // Match Renderer session language even if the following disk write fails.
        setNativeLanguage(command.payload.language, app.getLocale());
        syncApplicationMenu();
        syncMenuBarTray();
        try {
          const snapshot = GeneralSettingsSnapshotSchema.parse(
            await requireGeneralSettingsStore().save(command.payload)
          );
          const enablesTaskNotification =
            snapshot.settings.taskNotification &&
            !cachedGeneralSettings.taskNotification;
          syncGeneralSettings(snapshot.settings);
          detachedIpc.broadcast(
            { type: "generalSettings.changed", settings: snapshot.settings },
            event.sender
          );
          if (enablesTaskNotification) taskNotifier.notifyEnabled();
          return {
            status: "accepted",
            requestId: command.id,
            payload: snapshot
          };
        } catch (error: unknown) {
          return rejectedResult(
            command.id,
            "general_settings.save_failed",
            error instanceof Error ? error.message : "保存常规设置失败。",
            safeErrorDetails(error)
          );
        }
      }

      if (command.type === "generalSettings.openNotificationSettings") {
        return openNotificationSettings(command.id);
      }

      if (
        command.type === "long.createBook" ||
        command.type === "long.openExisting"
      ) {
        try {
          const workspaceDirectory = await requireSelectedWorkspaceDirectory();
          if (!workspaceDirectory) {
            return {
              status: "accepted",
              requestId: command.id,
              payload: null
            };
          }
          const defaultPath = workspaceResourceParent(
            workspaceDirectory,
            "book"
          );
          let selectedPath = defaultPath;
          if (command.type === "long.openExisting") {
            const selection = await dialog.showOpenDialog(dialogWindow, {
              title: nativeText("openLongProject"),
              defaultPath,
              properties: ["openDirectory"]
            });
            if (selection.canceled || selection.filePaths.length === 0) {
              return {
                status: "accepted",
                requestId: command.id,
                payload: null
              };
            }
            selectedPath = selection.filePaths[0]!;
          }
          const internalCommand = CommandEnvelopeSchema.parse(
            command.type === "long.createBook"
              ? createEnvelope(
                  "long.createBookAtPath",
                  {
                    parentDirectory: selectedPath,
                    input: command.payload
                  },
                  { id: command.id, context: command.context }
                )
              : createEnvelope(
                  "long.openAtPath",
                  { projectDirectory: selectedPath },
                  { id: command.id, context: command.context }
                )
          );
          const result = await supervisor.requestCommand(
            "core",
            internalCommand,
            0
          );
          if (result.status === "rejected") return result;
          return {
            status: "accepted",
            requestId: command.id,
            payload: LongOpenBookResultSchema.parse(result.payload)
          };
        } catch (error: unknown) {
          return rejectedResult(
            command.id,
            "long.forward_failed",
            error instanceof Error ? error.message : "长篇目录操作失败。",
            safeErrorDetails(error)
          );
        }
      }

      if (command.type === "long.chooseContinuationImportSource") {
        try {
          const selection = await dialog.showOpenDialog(dialogWindow, {
            title: nativeText("chooseContinuation"),
            defaultPath: app.getPath("documents"),
            buttonLabel: nativeText("scanChapters"),
            properties: ["openDirectory"]
          });
          const sourcePath = selection.filePaths[0];
          if (selection.canceled || !sourcePath) {
            return {
              status: "accepted",
              requestId: command.id,
              payload: null
            };
          }
          const internalCommand = CommandEnvelopeSchema.parse(
            createEnvelope(
              "long.previewContinuationImportAtPath",
              { sourcePath },
              { id: command.id, context: command.context }
            )
          );
          const result = await supervisor.requestCommand(
            "core",
            internalCommand,
            0
          );
          if (result.status === "rejected") return result;
          const preview = LongPreviewContinuationImportAtPathResultSchema.parse(
            result.payload
          );
          const { previewId, expiresAt } = continuationImportPreviews.register({
            webContentsId: event.sender.id,
            sourcePath,
            sourceFingerprint: preview.sourceFingerprint
          });
          const { sourceFingerprint: _sourceFingerprint, ...publicPreview } =
            preview;
          return {
            status: "accepted",
            requestId: command.id,
            payload: LongChooseContinuationImportSourceResultSchema.parse({
              ...publicPreview,
              previewId,
              expiresAt: new Date(expiresAt).toISOString()
            })
          };
        } catch (error: unknown) {
          return rejectedResult(
            command.id,
            "long.preview_continuation_import_failed",
            error instanceof Error ? error.message : "扫描续写章节文件夹失败。",
            safeErrorDetails(error)
          );
        }
      }

      if (command.type === "long.chooseLegacySyncSource") {
        try {
          const selection = await dialog.showOpenDialog(dialogWindow, {
            title: nativeText("chooseLegacyLong"),
            defaultPath: app.getPath("documents"),
            buttonLabel: nativeText("uploadPreview"),
            filters: [
              { name: nativeText("legacyLongArchive"), extensions: ["zip"] }
            ],
            properties: ["openFile"]
          });
          const sourcePath = selection.filePaths[0];
          if (selection.canceled || !sourcePath) {
            return { status: "accepted", requestId: command.id, payload: null };
          }
          const internalCommand = CommandEnvelopeSchema.parse(
            createEnvelope(
              "long.previewLegacySyncAtPath",
              { sourcePath },
              { id: command.id, context: command.context }
            )
          );
          const result = await supervisor.requestCommand(
            "core",
            internalCommand,
            0
          );
          if (result.status === "rejected") return result;
          const preview = LongPreviewLegacySyncAtPathResultSchema.parse(
            result.payload
          );
          const { previewId, expiresAt } = legacySyncPreviews.register({
            webContentsId: event.sender.id,
            sourcePath,
            sourceFingerprint: preview.sourceFingerprint
          });
          const { sourceFingerprint: _fingerprint, ...publicPreview } = preview;
          return {
            status: "accepted",
            requestId: command.id,
            payload: LongChooseLegacySyncSourceResultSchema.parse({
              ...publicPreview,
              previewId,
              expiresAt: new Date(expiresAt).toISOString()
            })
          };
        } catch (error: unknown) {
          return rejectedResult(
            command.id,
            "long.preview_legacy_sync_failed",
            error instanceof Error ? error.message : "读取旧版本压缩包失败。",
            safeErrorDetails(error)
          );
        }
      }

      if (command.type === "long.applyLegacySync") {
        try {
          const registration = legacySyncPreviews.resolve(
            command.payload.previewId,
            event.sender.id
          );
          const internalCommand = CommandEnvelopeSchema.parse(
            createEnvelope(
              "long.applyLegacySyncAtPath",
              {
                bookId: command.payload.bookId,
                modules: command.payload.modules,
                sourcePath: registration.sourcePath,
                expectedFingerprint: registration.sourceFingerprint
              },
              { id: command.id, context: command.context }
            )
          );
          const result = await supervisor.requestCommand(
            "core",
            internalCommand,
            0
          );
          if (result.status === "rejected") return result;
          legacySyncPreviews.consume(command.payload.previewId);
          return {
            status: "accepted",
            requestId: command.id,
            payload: LongApplyLegacySyncResultSchema.parse(result.payload)
          };
        } catch (error: unknown) {
          return rejectedResult(
            command.id,
            "long.apply_legacy_sync_failed",
            error instanceof Error ? error.message : "同步旧版本失败。",
            safeErrorDetails(error)
          );
        }
      }

      if (command.type === "long.importContinuation") {
        try {
          const registration = continuationImportPreviews.resolve(
            command.payload.previewId,
            event.sender.id
          );
          const workspaceDirectory = await requireSelectedWorkspaceDirectory();
          if (!workspaceDirectory) {
            return {
              status: "accepted",
              requestId: command.id,
              payload: null
            };
          }
          const internalCommand = CommandEnvelopeSchema.parse(
            createEnvelope(
              "long.importContinuationAtPath",
              {
                parentDirectory: workspaceResourceParent(
                  workspaceDirectory,
                  "book"
                ),
                sourcePath: registration.sourcePath,
                expectedFingerprint: registration.sourceFingerprint,
                title: command.payload.title,
                genre: command.payload.genre
              },
              { id: command.id, context: command.context }
            )
          );
          const result = await supervisor.requestCommand(
            "core",
            internalCommand,
            0
          );
          if (result.status === "rejected") return result;
          continuationImportPreviews.consume(command.payload.previewId);
          return {
            status: "accepted",
            requestId: command.id,
            payload: LongImportContinuationResultSchema.parse(result.payload)
          };
        } catch (error: unknown) {
          return rejectedResult(
            command.id,
            "long.import_continuation_failed",
            error instanceof Error ? error.message : "续写导入失败。",
            safeErrorDetails(error)
          );
        }
      }

      if (command.type === "long.importPortable") {
        try {
          const workspaceDirectory = await requireSelectedWorkspaceDirectory();
          if (!workspaceDirectory) {
            return {
              status: "accepted",
              requestId: command.id,
              payload: null
            };
          }
          const selection = await dialog.showOpenDialog(dialogWindow, {
            title: nativeText("importPortableLong"),
            defaultPath: app.getPath("documents"),
            buttonLabel: nativeText("selectImport"),
            filters: [
              {
                name: nativeText("portableLongProject"),
                extensions: ["json"]
              }
            ],
            properties: ["openFile"]
          });
          const sourcePath = selection.filePaths[0];
          if (selection.canceled || !sourcePath) {
            return {
              status: "accepted",
              requestId: command.id,
              payload: null
            };
          }
          const internalCommand = CommandEnvelopeSchema.parse(
            createEnvelope(
              "long.importPortableAtPath",
              {
                parentDirectory: workspaceResourceParent(
                  workspaceDirectory,
                  "book"
                ),
                sourcePath
              },
              { id: command.id, context: command.context }
            )
          );
          const result = await supervisor.requestCommand(
            "core",
            internalCommand,
            0
          );
          if (result.status === "rejected") return result;
          return {
            status: "accepted",
            requestId: command.id,
            payload: LongImportPortableResultSchema.parse(result.payload)
          };
        } catch (error: unknown) {
          return rejectedResult(
            command.id,
            "long.import_portable_failed",
            error instanceof Error ? error.message : "导入长篇可移植工程失败。",
            safeErrorDetails(error)
          );
        }
      }

      if (command.type.startsWith("dwPreset.")) {
        if (event.senderFrame !== event.sender.mainFrame)
          return rejectedResult(
            command.id,
            "dw_preset.untrusted_frame",
            "预设库操作仅允许从应用主界面发起。"
          );
        const testRunResult = await handleDwPresetTestRunCommands(
          {
            supervisor,
            ownerId: event.sender.id,
            registry: dwPresetTestRegistry,
            isEnabled: async () =>
              (await requireGeneralSettingsStore().list()).settings
                .experimentalDwPreset === true,
            resolveModel: (modelId) =>
              requireModelConfigStore().resolve(modelId),
            recordUsage: (record) => requireModelUsageStore().record(record)
          },
          command
        );
        if (testRunResult) return testRunResult;
        const result = await handleDwPresetCommands(
          {
            supervisor,
            window: dialogWindow,
            dialog,
            documentsPath: app.getPath("documents"),
            workspaceDirectory: async () =>
              (await requireWorkspaceDirectoryStore().list()).path,
            requireWorkspaceDirectory: requireSelectedWorkspaceDirectory
          },
          command
        );
        if (result) return result;
      }

      const libraryPackageResult = await handleLibraryPackageCommands(
        {
          supervisor,
          window: dialogWindow,
          dialog,
          documentsPath: app.getPath("documents"),
          appVersion: app.getVersion(),
          webContentsId: event.sender.id,
          previews: libraryPackagePreviews,
          requireSelectedWorkspaceDirectory
        },
        command
      );
      if (libraryPackageResult) return libraryPackageResult;

      const catalogProjectContext = {
        requireSelectedWorkspaceDirectory,
        workspaceGroupParent,
        workspaceResourceParent,
        dialog,
        supervisor
      };
      const templateResult = await handleBookTemplateCommands(
        catalogProjectContext,
        command,
        () => (bookTemplateStore ??= new BookTemplateStore(configurationPath))
      );
      if (templateResult) return templateResult;
      const catalogProjectResult = await handleCatalogProjectCommands(
        catalogProjectContext,
        command
      );
      if (catalogProjectResult) return catalogProjectResult;

      if (
        command.type === "long.resolveConflicts" ||
        command.type === "long.list" ||
        command.type === "long.open" ||
        command.type === "long.duplicateBook" ||
        command.type === "long.rename" ||
        command.type === "long.updateBindings" ||
        command.type === "long.getWorkspaceIndex" ||
        command.type === "long.readDocument" ||
        command.type === "long.readAgentsMd" ||
        command.type === "long.search" ||
        command.type === "long.writeDocument" ||
        command.type === "long.writeAgentsMd" ||
        command.type === "long.previewOperations" ||
        command.type === "long.applyOperations" ||
        command.type === "long.restoreOperations" ||
        command.type === "long.writeChapter" ||
        command.type === "long.commitChapter" ||
        command.type === "long.deleteLedgerCommit" ||
        command.type === "long.unregister" ||
        command.type === "long.delete"
      ) {
        try {
          const result = await supervisor.requestCommand(
            "core",
            command,
            catalogCommandTimeoutMs(command)
          );
          if (result.status === "rejected") return result;
          let payload: unknown;
          switch (command.type) {
            case "long.resolveConflicts":
              payload = LongResolveConflictsResultSchema.parse(result.payload);
              break;
            case "long.list":
              payload = LongListBooksResultSchema.parse(result.payload);
              break;
            case "long.open":
            case "long.duplicateBook":
            case "long.rename":
            case "long.updateBindings":
              payload = LongOpenBookResultSchema.parse(result.payload);
              break;
            case "long.getWorkspaceIndex":
              payload = LongWorkspaceIndexResultSchema.parse(result.payload);
              break;
            case "long.readDocument":
              payload = LongReadDocumentResultSchema.parse(result.payload);
              break;
            case "long.readAgentsMd":
              payload = LongReadAgentsMdResultSchema.parse(result.payload);
              break;
            case "long.search":
              payload = LongSearchResultSchema.parse(result.payload);
              break;
            case "long.writeDocument":
              payload = LongWriteDocumentResultSchema.parse(result.payload);
              break;
            case "long.writeAgentsMd":
              payload = LongWriteAgentsMdResultSchema.parse(result.payload);
              break;
            case "long.previewOperations":
              payload = LongPreviewOperationsResultSchema.parse(result.payload);
              break;
            case "long.applyOperations":
              payload = LongApplyOperationsResultSchema.parse(result.payload);
              break;
            case "long.restoreOperations":
              payload = LongRestoreOperationsResultSchema.parse(result.payload);
              break;
            case "long.writeChapter":
              payload = LongWriteChapterResultSchema.parse(result.payload);
              break;
            case "long.commitChapter":
              payload = LongCommitChapterResultSchema.parse(result.payload);
              break;
            case "long.deleteLedgerCommit":
              payload = LongDeleteLedgerCommitResultSchema.parse(
                result.payload
              );
              break;
            case "long.unregister":
            case "long.delete":
              payload = LongRemoveBookResultSchema.parse(result.payload);
              if (command.type === "long.delete") {
                await forgetBookTeamBinding(command.payload.bookId);
              }
              break;
          }
          return { status: "accepted", requestId: command.id, payload };
        } catch (error: unknown) {
          const timedOut = error instanceof UtilityCommandTimeoutError;
          return rejectedResult(
            command.id,
            timedOut ? "long.command_timeout" : "long.forward_failed",
            timedOut
              ? catalogCommandTimeoutMessage(command)
              : error instanceof Error
                ? error.message
                : "长篇操作失败。",
            safeErrorDetails(error)
          );
        }
      }

      if (command.type === "catalog.chooseExternalLibraryEntries") {
        try {
          const selection = await dialog.showOpenDialog(
            dialogWindow,
            command.payload.sourceKind === "directory"
              ? {
                  title: nativeText("chooseLibraryFolder"),
                  properties: ["openDirectory"]
                }
              : {
                  title: nativeText("chooseLibraryFile"),
                  properties: ["openFile", "multiSelections"],
                  filters: [
                    {
                      name: nativeText("documents"),
                      extensions: [
                        "txt",
                        "md",
                        "markdown",
                        "doc",
                        "docx",
                        "pdf"
                      ]
                    }
                  ]
                }
          );
          if (selection.canceled || selection.filePaths.length === 0) {
            return {
              status: "accepted",
              requestId: command.id,
              payload: null
            };
          }
          return {
            status: "accepted",
            requestId: command.id,
            payload: ExternalLibrarySelectionResultSchema.parse(
              await readExternalLibraryEntries(
                command.payload.sourceKind,
                selection.filePaths
              )
            )
          };
        } catch (error: unknown) {
          return rejectedResult(
            command.id,
            "catalog.choose_external_library_entries_failed",
            error instanceof Error ? error.message : "读取外部资料失败。",
            safeErrorDetails(error)
          );
        }
      }

      const rendererFlushResult = rendererStateFlush.handleCommand(
        event.sender.id,
        command
      );
      if (rendererFlushResult) return rendererFlushResult;

      const rendererStateResult = await handleRendererStateCommands(
        { supervisor, activeRuns },
        command
      );
      if (rendererStateResult) return rendererStateResult;
      const conversationExportResult = await handleConversationExportCommands(
        {
          supervisor,
          dialog,
          getMainWindow: () => dialogWindow,
          senderWebContentsId: event.sender.id
        },
        command
      );
      if (conversationExportResult) return conversationExportResult;

      if (
        command.type === "catalog.reorderLibrary" ||
        command.type === "catalog.createUnboundEntry" ||
        command.type === "catalog.previewLibraryStructure" ||
        command.type === "catalog.applyLibraryStructure" ||
        command.type === "catalog.index" ||
        command.type === "catalog.readDocument" ||
        command.type === "catalog.readWeMediaWorkspace" ||
        command.type === "catalog.readWritingContext" ||
        command.type === "catalog.writeWritingContext" ||
        command.type === "catalog.snapshot" ||
        command.type === "catalog.loadDraftRecovery" ||
        command.type === "catalog.saveDraftRecovery" ||
        command.type === "catalog.updateBook" ||
        command.type === "catalog.mutateCharacterStructure" ||
        command.type === "catalog.mutatePlotStructure" ||
        command.type === "catalog.mutateWeMediaStages" ||
        command.type === "catalog.mutateAcademicFramework" ||
        command.type === "catalog.createAcademicReferenceCard" ||
        command.type === "catalog.updateAcademicReferenceCard" ||
        command.type === "catalog.deleteAcademicReferenceCard" ||
        command.type === "catalog.mutateAcademicManuscript" ||
        command.type === "catalog.updateLibraryGroup" ||
        command.type === "catalog.updateLibrary" ||
        command.type === "catalog.deleteBook" ||
        command.type === "catalog.saveDocument" ||
        command.type === "catalog.createDraftSection" ||
        command.type === "catalog.createDraftSections" ||
        command.type === "catalog.deleteDraftSection" ||
        command.type === "catalog.moveDraftSection" ||
        command.type === "catalog.saveLibraryEntry" ||
        command.type === "catalog.createLibraryEntry" ||
        command.type === "catalog.importLibraryEntries" ||
        command.type === "catalog.removeLibraryEntry" ||
        command.type === "catalog.moveLibraryEntry" ||
        command.type === "catalog.unregisterProject" ||
        command.type === "catalog.deleteProject" ||
        command.type === "catalog.duplicateProject"
      ) {
        try {
          const result = await supervisor.requestCommand(
            "core",
            command,
            catalogCommandTimeoutMs(command)
          );
          if (result.status === "rejected") {
            return result;
          }
          let payload: unknown;
          switch (command.type) {
            case "catalog.reorderLibrary":
              payload = LibraryOrganizationSchema.parse(result.payload);
              break;
            case "catalog.createUnboundEntry":
              payload = CreateUnboundEntryResultSchema.parse(result.payload);
              break;
            case "catalog.previewLibraryStructure":
              payload = LibraryStructurePlanSchema.parse(result.payload);
              break;
            case "catalog.applyLibraryStructure": {
              payload = LibraryStructureResultSchema.parse(result.payload);
              const rawMoves = command.payload.operations.flatMap((op) => {
                if (op.action !== "move-entries") return [];
                return op.entryIds.map((entryId) => ({
                  sourceLibraryId: op.libraryId,
                  target: op.target,
                  entryId
                }));
              });
              if (rawMoves.length > 0) {
                let unboundId: string | undefined;
                if (rawMoves.some((item) => item.target.kind === "unbound")) {
                  try {
                    const idxRes = await supervisor.requestCommand(
                      "core",
                      createEnvelope(
                        "catalog.index",
                        {},
                        { id: createId("catalog-index") }
                      ),
                      15_000
                    );
                    if (idxRes.status === "accepted") {
                      const idx = CatalogIndexSnapshotSchema.parse(
                        idxRes.payload
                      );
                      const libs =
                        command.payload.domain === "material"
                          ? idx.materials
                          : idx.skills;
                      unboundId = libs.find((lib) => lib.isUnbound)?.id;
                    }
                  } catch {
                    // Best-effort lookup for unbound target library id.
                  }
                }
                const resolvedMoves = rawMoves.flatMap((item) => {
                  const targetLibraryId =
                    item.target.kind === "library"
                      ? item.target.libraryId
                      : unboundId;
                  return targetLibraryId &&
                    targetLibraryId !== item.sourceLibraryId
                    ? [
                        {
                          sourceLibraryId: item.sourceLibraryId,
                          targetLibraryId,
                          entryId: item.entryId
                        }
                      ]
                    : [];
                });
                if (resolvedMoves.length > 0) {
                  await (bookTemplateStore ??= new BookTemplateStore(
                    configurationPath
                  ))
                    .migrateMovedEntryBindings(
                      command.payload.domain,
                      resolvedMoves
                    )
                    .catch(() => undefined);
                }
              }
              break;
            }
            case "catalog.index":
              payload = CatalogIndexSnapshotSchema.parse(result.payload);
              break;
            case "catalog.readDocument":
              payload = CatalogReadDocumentResultSchema.parse(result.payload);
              break;
            case "catalog.readWeMediaWorkspace":
              payload = WeMediaWorkspaceSnapshotSchema.parse(result.payload);
              break;
            case "catalog.readWritingContext":
              payload = ReadWritingContextResultSchema.parse(result.payload);
              break;
            case "catalog.writeWritingContext":
              payload = WriteWritingContextResultSchema.parse(result.payload);
              break;
            case "catalog.snapshot":
              payload = CatalogSnapshotSchema.parse(result.payload);
              break;
            case "catalog.loadDraftRecovery":
              payload = CatalogDraftRecoverySchema.parse(result.payload);
              break;
            case "catalog.saveDraftRecovery":
              payload = CatalogDraftRecoverySaveResultSchema.parse(
                result.payload
              );
              break;
            case "catalog.deleteBook":
              payload = DeleteBookResultSchema.parse(result.payload);
              await forgetBookTeamBinding(command.payload.bookId);
              break;
            case "catalog.saveDocument":
              payload = SaveDocumentResultSchema.parse(result.payload);
              break;
            case "catalog.createDraftSection":
              payload = CatalogDraftSectionSchema.parse(result.payload);
              break;
            case "catalog.createDraftSections":
              payload = CreateDraftSectionsResultSchema.parse(result.payload);
              break;
            case "catalog.deleteDraftSection":
              payload = DeleteDraftSectionResultSchema.parse(result.payload);
              break;
            case "catalog.moveDraftSection":
              payload = MoveDraftSectionResultSchema.parse(result.payload);
              break;
            case "catalog.saveLibraryEntry":
            case "catalog.createLibraryEntry":
              payload = CatalogLibraryEntrySchema.parse(result.payload);
              break;
            case "catalog.importLibraryEntries":
              payload = ImportLibraryEntriesResultSchema.parse(result.payload);
              break;
            case "catalog.removeLibraryEntry":
              payload = RemoveLibraryEntryResultSchema.parse(result.payload);
              break;
            case "catalog.moveLibraryEntry":
              payload = MoveLibraryEntryResultSchema.parse(result.payload);
              if (
                command.payload.sourceLibraryId !==
                command.payload.targetLibraryId
              ) {
                await (bookTemplateStore ??= new BookTemplateStore(
                  configurationPath
                ))
                  .migrateMovedEntryBindings(command.payload.domain, [
                    {
                      sourceLibraryId: command.payload.sourceLibraryId,
                      targetLibraryId: command.payload.targetLibraryId,
                      entryId: command.payload.entryId
                    }
                  ])
                  .catch(() => undefined);
              }
              break;
            case "catalog.updateLibrary":
              payload = CatalogLibrarySchema.parse(result.payload);
              break;
            case "catalog.unregisterProject":
              payload = UnregisterCatalogProjectResultSchema.parse(
                result.payload
              );
              break;
            case "catalog.deleteProject":
              payload = DeleteCatalogProjectResultSchema.parse(result.payload);
              break;
            case "catalog.duplicateProject":
              payload = DuplicateCatalogProjectResultSchema.parse(
                result.payload
              );
              break;
            case "catalog.updateBook":
            case "catalog.mutateCharacterStructure":
            case "catalog.mutatePlotStructure":
              payload = BookSchema.parse(result.payload);
              break;
            case "catalog.mutateWeMediaStages":
              payload = WeMediaBookSchema.parse(result.payload);
              break;
            case "catalog.mutateAcademicFramework":
              payload = AcademicBookSchema.parse(result.payload);
              break;
            case "catalog.createAcademicReferenceCard":
              payload = CreateAcademicReferenceCardResultSchema.parse(
                result.payload
              );
              break;
            case "catalog.updateAcademicReferenceCard":
              payload = UpdateAcademicReferenceCardResultSchema.parse(
                result.payload
              );
              break;
            case "catalog.deleteAcademicReferenceCard":
              payload = DeleteAcademicReferenceCardResultSchema.parse(
                result.payload
              );
              break;
            case "catalog.mutateAcademicManuscript":
              payload = MutateAcademicManuscriptResultSchema.parse(
                result.payload
              );
              break;
            case "catalog.updateLibraryGroup":
              payload = CatalogLibraryGroupSchema.parse(result.payload);
              break;
          }
          if (
            command.type === "catalog.saveLibraryEntry" ||
            command.type === "catalog.createLibraryEntry" ||
            command.type === "catalog.removeLibraryEntry" ||
            command.type === "catalog.updateBook"
          ) {
            if (officialAgentStore?.getStateSync().hasSiteApiKey) {
              const active = officialAgentDebouncedSync.getActive();
              if (
                active &&
                (command.type !== "catalog.updateBook" ||
                  active.workId === command.payload.bookId)
              ) {
                officialAgentDebouncedSync.schedule();
              }
            }
          }
          return { status: "accepted", requestId: command.id, payload };
        } catch (error: unknown) {
          const timedOut = error instanceof UtilityCommandTimeoutError;
          return rejectedResult(
            command.id,
            timedOut ? "catalog.command_timeout" : "catalog.forward_failed",
            timedOut
              ? catalogCommandTimeoutMessage(command)
              : error instanceof Error
                ? error.message
                : "目录操作失败。",
            safeErrorDetails(error)
          );
        }
      }

      const mayChangeSiteKey =
        command.type === "models.save" ||
        command.type === "models.saveSiteOfficialToken" ||
        command.type === "models.clearSiteOfficialToken";
      const previousSiteKey = mayChangeSiteKey
        ? await resolveSiteOfficialApiKey().catch(() => undefined)
        : undefined;
      const modelCommandResult = await handleModelCommands(
        {
          requireModelConfigStore,
          requireModelUsageStore,
          listRemoteModels,
          remoteFetch: electronRemoteFetch,
          supervisor,
          ownerId: event.sender.id,
          modelTestRegistry
        },
        command
      );
      if (modelCommandResult) {
        const currentSiteKey = mayChangeSiteKey
          ? await resolveSiteOfficialApiKey().catch(() => undefined)
          : undefined;
        if (previousSiteKey !== currentSiteKey) {
          siteTools.invalidate();
          const store = requireOfficialAgentStore();
          await clearOfficialAgentAccount({
            store,
            tokenCache: officialAgentTokenCache,
            debouncedSync: officialAgentDebouncedSync,
            request: supervisor.requestCommand.bind(supervisor),
            warn: (message, error) => console.warn(message, error)
          });
          if (currentSiteKey) {
            store.setHasSiteApiKeySync(true);
            void refreshOfficialAgentOverview({
              store,
              tokenCache: officialAgentTokenCache,
              resolveSiteApiKey: resolveSiteOfficialApiKey,
              fetch: electronRemoteFetch,
              siteApiBaseUrl: resolveOfficialAgentSiteApiBaseUrl(),
              warn: (message, error) => console.warn(message, error)
            }).catch((error: unknown) => {
              console.warn(
                "DeepWrite failed to refresh official agent overview after saving official site key:",
                error
              );
            });
          }
        }
        return modelCommandResult;
      }

      const teamResult = await handleAgentTeamCommands(
        {
          requireAgentTeamConfigStore,
          getMainWindow: () => dialogWindow,
          dialog,
          getDocumentsPath: () => app.getPath("documents")
        },
        command
      );
      if (teamResult) {
        if (
          teamResult.status === "accepted" &&
          command.type !== "agentTeams.list" &&
          command.type !== "agentTeams.exportPackage"
        )
          detachedIpc.broadcast(
            { type: "agentTeamCatalog.changed" },
            event.sender
          );
        return teamResult;
      }

      const agentConfigHandler:
        | {
            errorCode: string;
            fallback: string;
            run: () => Promise<unknown>;
          }
        | undefined =
        command.type === "workspaceAgents.list"
          ? {
              errorCode: "workspace_agents.list_failed",
              fallback: "加载创作空间智能体设置失败。",
              run: async () =>
                WorkspaceAgentSettingsSchema.parse(
                  await requireWorkspaceAgentConfigStore().list(
                    command.payload.workspaceType
                  )
                )
            }
          : command.type === "workspaceAgents.save"
            ? {
                errorCode: "workspace_agents.save_failed",
                fallback: "保存创作空间智能体设置失败。",
                run: async () =>
                  WorkspaceAgentSettingsSchema.parse(
                    await requireWorkspaceAgentConfigStore().save(
                      command.payload
                    )
                  )
              }
            : command.type === "workspaceAgents.reset"
              ? {
                  errorCode: "workspace_agents.reset_failed",
                  fallback: "恢复创作空间默认设置失败。",
                  run: async () =>
                    WorkspaceAgentSettingsSchema.parse(
                      await requireWorkspaceAgentConfigStore().reset(
                        command.payload.workspaceType,
                        command.payload.agentId
                      )
                    )
                }
              : command.type === "longAgents.list"
                ? {
                    errorCode: "long_agents.list_failed",
                    fallback: "加载长篇智能体设置失败。",
                    run: async () =>
                      LongAgentSettingsSchema.parse(
                        await requireLongAgentConfigStore().list()
                      )
                  }
                : command.type === "longAgents.save"
                  ? {
                      errorCode: "long_agents.save_failed",
                      fallback: "保存长篇智能体设置失败。",
                      run: async () =>
                        LongAgentSettingsSchema.parse(
                          await requireLongAgentConfigStore().save(
                            command.payload
                          )
                        )
                    }
                  : command.type === "longAgents.reset"
                    ? {
                        errorCode: "long_agents.reset_failed",
                        fallback: "恢复长篇智能体默认设置失败。",
                        run: async () =>
                          LongAgentSettingsSchema.parse(
                            await requireLongAgentConfigStore().reset(
                              command.payload.agentId
                            )
                          )
                      }
                    : command.type === "wemediaAgents.list"
                      ? {
                          errorCode: "wemedia_agents.list_failed",
                          fallback: "加载自媒体智能体设置失败。",
                          run: async () =>
                            WeMediaAgentSettingsSchema.parse(
                              await requireWeMediaAgentConfigStore().list()
                            )
                        }
                      : command.type === "wemediaAgents.save"
                        ? {
                            errorCode: "wemedia_agents.save_failed",
                            fallback: "保存自媒体智能体设置失败。",
                            run: async () =>
                              WeMediaAgentSettingsSchema.parse(
                                await requireWeMediaAgentConfigStore().save(
                                  command.payload
                                )
                              )
                          }
                        : command.type === "wemediaAgents.reset"
                          ? {
                              errorCode: "wemedia_agents.reset_failed",
                              fallback: "恢复自媒体智能体默认设置失败。",
                              run: async () =>
                                WeMediaAgentSettingsSchema.parse(
                                  await requireWeMediaAgentConfigStore().reset(
                                    command.payload.agentId
                                  )
                                )
                            }
                          : command.type === "academicAgents.list"
                            ? {
                                errorCode: "academic_agents.list_failed",
                                fallback: "加载学术智能体设置失败。",
                                run: async () =>
                                  AcademicAgentSettingsSchema.parse(
                                    await requireAcademicAgentConfigStore().list()
                                  )
                              }
                            : command.type === "academicAgents.save"
                              ? {
                                  errorCode: "academic_agents.save_failed",
                                  fallback: "保存学术智能体设置失败。",
                                  run: async () =>
                                    AcademicAgentSettingsSchema.parse(
                                      await requireAcademicAgentConfigStore().save(
                                        command.payload
                                      )
                                    )
                                }
                              : command.type === "academicAgents.reset"
                                ? {
                                    errorCode: "academic_agents.reset_failed",
                                    fallback: "恢复学术智能体默认设置失败。",
                                    run: async () =>
                                      AcademicAgentSettingsSchema.parse(
                                        await requireAcademicAgentConfigStore().reset(
                                          command.payload.agentId
                                        )
                                      )
                                  }
                                : command.type === "libraryAgents.list"
                                  ? {
                                      errorCode: "library_agents.list_failed",
                                      fallback: "加载资料库智能体设置失败。",
                                      run: async () =>
                                        LibraryAgentSettingsSchema.parse(
                                          await requireLibraryAgentConfigStore().list()
                                        )
                                    }
                                  : command.type === "libraryAgents.save"
                                    ? {
                                        errorCode: "library_agents.save_failed",
                                        fallback: "保存资料库智能体设置失败。",
                                        run: async () =>
                                          LibraryAgentSettingsSchema.parse(
                                            await requireLibraryAgentConfigStore().save(
                                              command.payload
                                            )
                                          )
                                      }
                                    : command.type === "libraryAgents.reset"
                                      ? {
                                          errorCode:
                                            "library_agents.reset_failed",
                                          fallback:
                                            "恢复资料库智能体默认设置失败。",
                                          run: async () =>
                                            LibraryAgentSettingsSchema.parse(
                                              await requireLibraryAgentConfigStore().reset(
                                                command.payload.domain
                                              )
                                            )
                                        }
                                      : undefined;
      if (agentConfigHandler) {
        try {
          return {
            status: "accepted",
            requestId: command.id,
            payload: await agentConfigHandler.run()
          };
        } catch (error: unknown) {
          return rejectedResult(
            command.id,
            agentConfigHandler.errorCode,
            error instanceof Error
              ? error.message
              : agentConfigHandler.fallback,
            safeErrorDetails(error)
          );
        }
      }

      const mysteryResult = await handleMysteryCommands(
        {
          getMainWindow: () => dialogWindow,
          supervisor,
          dialog,
          requireSelectedWorkspaceDirectory,
          requireMysteryAgentConfigStore,
          forgetBookTeamBinding
        },
        command
      );
      if (mysteryResult) return mysteryResult;

      if (
        command.type === "antigravity.mappingChanges" ||
        command.type === "antigravity.applyMappingWriteback"
      ) {
        if (
          command.type === "antigravity.applyMappingWriteback" &&
          hasActiveResourceRun(
            activeRuns.size,
            activeRunResourceIds(activeRuns.values()),
            [command.payload.workId]
          )
        ) {
          return rejectedResult(
            command.id,
            "antigravity.work_busy",
            "请等待作品的智能体运行结束后再回写。"
          );
        }
        const result = await supervisor.requestCommand("core", command, 60_000);
        if (
          command.type === "antigravity.applyMappingWriteback" &&
          result.status === "accepted"
        ) {
          const libraries = new Set(
            AntigravityWritebackResultSchema.parse(result.payload).flatMap(
              ({ status, libraryId }) =>
                status === "applied" && libraryId ? [libraryId] : []
            )
          );
          for (const resourceId of libraries) {
            broadcastEvent(
              SystemEventEnvelopeSchema.parse(
                createEnvelope(
                  "externalControl.resource_changed",
                  { domain: "library", resourceId },
                  { id: createId("evt_antigravity_writeback") }
                )
              )
            );
          }
        }
        return result;
      }

      const sessionResult = await handleSessionCommands(
        {
          localAgent,
          antigravity: antigravitySetup,
          antigravityBridgeEntry: fileURLToPath(
            new URL("./extras/antigravity/bridge-entry.js", import.meta.url)
          ),
          officialAgent: requireOfficialAgentStore(),
          officialAgentTokenCache,
          resolveSiteOfficialApiKey,
          officialAgentFetch: electronRemoteFetch,
          officialAgentSiteApiBaseUrl: resolveOfficialAgentSiteApiBaseUrl(),
          onOfficialAgentWorkPrepared: (work) =>
            work
              ? officialAgentDebouncedSync.remember(work)
              : officialAgentDebouncedSync.cancel(),
          activeRuns,
          supervisor,
          pendingUsageContexts,
          terminalRuns,
          requireModelConfigStore,
          requireWorkspaceAgentConfigStore,
          requireLongAgentConfigStore,
          requireWeMediaAgentConfigStore,
          requireAcademicAgentConfigStore,
          requireMysteryAgentConfigStore,
          requireAgentTeamConfigStore,
          requireLibraryAgentConfigStore,
          requireGeneralSettingsStore,
          resolveWebSearch,
          resolveRankRadarRoot
        },
        command
      );
      if (sessionResult) return sessionResult;

      throw new Error("Unreachable command variant after schema validation.");
    }
  );
}

let startupCompactionScheduled = false;
const STARTUP_COMPACTION_MAX_RETRIES = 3;
const STARTUP_COMPACTION_RETRY_DELAY_MS = 15_000;

function scheduleStartupConversationCompaction(
  delayMs = 1_200,
  retriesRemaining = STARTUP_COMPACTION_MAX_RETRIES
): void {
  if (
    (delayMs === 1_200 && startupCompactionScheduled) ||
    process.env.DEEPWRITE_SMOKE === "1" ||
    process.env.DEEPWRITE_STORAGE_SMOKE
  ) {
    return;
  }
  startupCompactionScheduled = true;
  const retryLater = () => {
    if (retriesRemaining > 0 && !quitting && !shutdownComplete) {
      scheduleStartupConversationCompaction(
        STARTUP_COMPACTION_RETRY_DELAY_MS,
        retriesRemaining - 1
      );
    }
  };
  const timer = setTimeout(() => {
    void (async () => {
      if (quitting || shutdownComplete) return;
      if (activeRuns.size > 0) {
        retryLater();
        return;
      }
      try {
        const status = await storageSettingsService?.getCompactionStatus();
        if (
          status &&
          (status.phase === "needed" || status.phase === "failed")
        ) {
          if (activeRuns.size > 0 || quitting || shutdownComplete) {
            if (!quitting && !shutdownComplete) retryLater();
            return;
          }
          const result = await storageSettingsService?.compactConversations();
          if (result?.phase === "needed") {
            retryLater();
          }
        }
      } catch (error: unknown) {
        if (
          error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "storage_settings.busy"
        ) {
          retryLater();
          return;
        }
        console.warn(
          "DeepWrite startup conversation compaction failed:",
          error
        );
      }
    })();
  }, delayMs);
  timer.unref();
}

async function announceReady(window: BrowserWindow): Promise<void> {
  if (quitting || shutdownComplete) return;
  const health = SystemHealthPayloadSchema.parse(
    await supervisor.collectHealth()
  );
  if (quitting || shutdownComplete) return;
  const event = SystemReadyEventEnvelopeSchema.parse(
    createEnvelope("system.ready", health, { id: createId("evt_ready") })
  ) as SystemEventEnvelope;
  if (!window.isDestroyed()) {
    window.webContents.send(IPC_EVENT_CHANNEL, event);
  }

  if (process.env.DEEPWRITE_STORAGE_SMOKE) {
    try {
      console.log(
        `DEEPWRITE_STORAGE_SMOKE_OK ${JSON.stringify(await runStorageSmoke(window))}`
      );
    } catch (error) {
      console.error(`DEEPWRITE_STORAGE_SMOKE_FAIL ${smokeErrorMessage(error)}`);
    } finally {
      app.quit();
    }
    return;
  }
  if (process.env.DEEPWRITE_SMOKE === "1") {
    try {
      await runApplicationSmoke(
        health,
        supervisor,
        window,
        (tap) => {
          smokeEventTap = tap;
        },
        externalControl.call
      );
    } catch (error: unknown) {
      console.error(`DEEPWRITE_SMOKE_FAIL ${smokeErrorMessage(error)}`);
    } finally {
      app.quit();
    }
    return;
  }
  scheduleStartupConversationCompaction();
}

applyNetworkProxyPreference(false);

if (!hasSingleInstanceLock) {
  shutdownComplete = true;
  app.quit();
} else {
  app.on("second-instance", () => {
    mainWindowStartupGate.requestShow();
  });
  app.on("second-instance", (_event, argv) => {
    if (
      !quitting &&
      !shutdownComplete &&
      argv.includes(EXTERNAL_CONTROL_LAUNCH_FLAG)
    )
      void externalControl.noteLaunchRequest();
  });
  if (process.argv.includes(EXTERNAL_CONTROL_LAUNCH_FLAG))
    void externalControl.noteLaunchRequest();

  void desktopStartup.run(async () => {
    await app.whenReady();
    if (quitting || shutdownComplete) return;
    setNativeLanguage("auto", app.getLocale());
    syncApplicationMenu();
    // Windows attributes system notifications to this id; it matches appId.
    if (process.platform === "win32")
      app.setAppUserModelId("cn.deepwrite.desktop");
    const userDataPath = configureBootstrapEnvironment(
      app,
      import.meta.env.MAIN_VITE_DEEPWRITE_APP_MODE,
      storageBootstrap?.locations.defaultPath
    );
    if (storageBootstrap) {
      recordStorageBootstrapOwner(
        storageBootstrap.locations.defaultPath,
        process.env.DEEPWRITE_MAIN_INSTANCE_ID ?? ""
      );
    }
    const services = await desktopStartup.step("services", () =>
      createDesktopServices({
        siteTools,
        onSiteKeyInvalidated: (generation) =>
          supervisor.invalidateSiteWebSearch(generation),
        userDataPath,
        configurationPath,
        appVersion: app.getVersion(),
        command: (command) => supervisor.requestCommand("core", command, 0),
        busy: () => activeRuns.size > 0,
        resourceChanged: (change) =>
          broadcastEvent(
            SystemEventEnvelopeSchema.parse(
              createEnvelope("externalControl.resource_changed", change, {
                id: createId("evt_device_sync")
              })
            ),
            true
          ),
        log: desktopStartup.log,
        cloudBackupWorkerPath: fileURLToPath(
          new URL("./extras/cloud-backup/worker-entry.js", import.meta.url)
        ),
        installUpdate: () =>
          beginGracefulShutdown({
            installUpdate: true,
            entry: "install-update"
          }),
        confirmUpdateInstall: () => confirmUpdateInstall(mainWindow)
      })
    );
    ({
      modelConfigStore,
      modelUsageStore,
      softwareTokenUsageReporter,
      workspaceAgentConfigStore,
      agentTeamConfigStore,
      libraryAgentConfigStore,
      longAgentConfigStore,
      wemediaAgentConfigStore,
      academicAgentConfigStore,
      mysteryAgentConfigStore,
      extrasAgentService,
      workspaceDirectoryStore,
      appearanceService,
      generalSettingsStore,
      voiceService,
      imageService,
      webSearchService,
      coverRenderService,
      updateService,
      appAlertStore,
      cloudBackupService,
      deviceSyncService,
      marketplaceClient,
      agentTeamMarketplaceClient,
      plazaClient,
      feedbackClient,
      rankRadarService
    } = services);
    if (quitting || shutdownComplete) return;
    voiceTtsService = new VoiceTtsService(configurationPath, {
      siteTools,
      emitEvent: (ownerId, event) => {
        for (const window of BrowserWindow.getAllWindows()) {
          if (window.isDestroyed()) continue;
          if (
            event.kind === "local-status" ||
            window.webContents.id === ownerId
          )
            window.webContents.send(VOICE_TTS_EVENT_CHANNEL, event);
        }
      },
      chooseDirectory: async (ownerId) => {
        const owner =
          BrowserWindow.getAllWindows().find(
            (window) =>
              !window.isDestroyed() && window.webContents.id === ownerId
          ) ?? mainWindow;
        if (!owner) return null;
        const selection = await dialog.showOpenDialog(owner, {
          properties: ["openDirectory"]
        });
        return selection.canceled ? null : (selection.filePaths[0] ?? null);
      }
    });
    const initializedOfficialAgentStore = requireOfficialAgentStore();
    void resolveSiteOfficialApiKey()
      .then((key) => {
        initializedOfficialAgentStore.setHasSiteApiKeySync(Boolean(key));
      })
      .catch(() => {
        // Ignore startup key probe errors; officialAgent.getState will re-check.
      });
    storageSettingsService = createStorageSettingsService({
      locations: storageBootstrap!.locations,
      workspace: requireWorkspaceDirectoryStore,
      getWindow: requireMainWindow,
      busy: () =>
        quitting ||
        activeRuns.size > 0 ||
        pendingUsageContexts.size > 0 ||
        localBackupController.isBusy() ||
        bookShareController.isBusy(),
      flushRenderer: () => flushWindowState(mainWindow),
      restart: () => {
        quitting = true;
        setImmediate(() =>
          beginGracefulShutdown({ entry: "storage-migration" })
        );
      },
      command: (command) => supervisor.requestCommand("core", command, 0)
    });
    if (storageBootstrap?.migrationError) {
      void dialog.showMessageBox({
        type: "warning",
        title: nativeText("migrationIncomplete"),
        message: storageBootstrap.migrationError
      });
    }
    installAppearanceFontProtocolHandler(appearanceService);
    installBookImageProtocolHandler((command) =>
      supervisor.requestCommand("core", command, 0)
    );
    installCoverProtocolHandler((command) =>
      supervisor.requestCommand("core", command, 0)
    );
    await desktopStartup.step("workspace", async () => {
      const store = services.workspaceDirectoryStore;
      const rejected = await store.rejectedPath();
      const current = await store.initializeDefault(app.getPath("documents"));
      if (!quitting && !shutdownComplete && rejected && current.path) {
        void dialog.showMessageBox({
          type: "warning",
          title: nativeText("workspaceRejected"),
          message: nativeText("workspaceRejected"),
          detail: nativeMessages().workspaceRejectedDetails(
            rejected,
            current.path
          )
        });
      }
    });
    if (quitting || shutdownComplete) return;
    await desktopStartup.step("appearance", loadAndSyncNativeAppearanceChrome);
    if (quitting || shutdownComplete) return;
    await desktopStartup.step("settings", async () => {
      const { settings } = await services.generalSettingsStore.list();
      if (quitting || shutdownComplete) return;
      syncGeneralSettings(settings);
      await waitForNetworkProxyPreference().catch(() => undefined);
    });
    if (quitting || shutdownComplete) return;
    refreshDesktopServices(services, desktopStartup.log);
    updateService.subscribe((state) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(UPDATE_STATE_EVENT_CHANNEL, state);
      }
    });
    await desktopStartup.step("utilities", () => {
      registerIpc();
      supervisor.startAll();
      utilitiesStarted = true;
    });
    if (quitting || shutdownComplete) return;
    await desktopStartup.step("window", () => {
      mainWindow = createMainWindow();
    });
    if (quitting || shutdownComplete) return;
    const failedUpdate = updateService.takeFailedInstall();
    if (failedUpdate) showFailedUpdateNotice(mainWindow, failedUpdate);
    mainWindowStartupGate.markReady();
    void directoryService().start().catch(console.warn);
    app.on("browser-window-focus", directoryService().reconcile);
    powerMonitor.on("resume", directoryService().reconcile);
    void externalControl.sync(cachedGeneralSettings.externalControlEnabled);

    const inactive = new Set<string>();
    const suspendRelay = (reason: string) => {
      inactive.add(reason);
      externalRelay.suspend();
    };
    const resumeRelay = (reason: string) => {
      inactive.delete(reason);
      if (!inactive.size) externalRelay.resume();
    };
    powerMonitor.on("suspend", () => suspendRelay("suspend"));
    powerMonitor.on("resume", () => resumeRelay("suspend"));
    powerMonitor.on("lock-screen", () => suspendRelay("lock"));
    powerMonitor.on("unlock-screen", () => resumeRelay("lock"));
    if (powerMonitor.getSystemIdleState(1) === "locked") suspendRelay("lock");
    void externalRelay
      .start()
      .catch(() => console.warn("External relay settings unavailable"));
    app.on("activate", () => {
      showMainWindow();
    });
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", (event) => {
  localAgent.pi.cancelLogin();
  if (shutdownComplete) {
    return;
  }
  event.preventDefault();
  beginGracefulShutdown();
});

app.on("will-quit", () => shutdownDiagnostics.write("will-quit"));
app.on("quit", (_event, exitCode) =>
  shutdownDiagnostics.write("main.quit", { exitCode })
);
