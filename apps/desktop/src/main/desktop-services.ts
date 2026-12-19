import {
  CatalogIndexSnapshotSchema,
  CatalogInstallMarketplaceSkillContentResultSchema,
  MarketplaceMaterialInstallResultSchema,
  CommandEnvelopeSchema,
  createEnvelope,
  type CommandEnvelope,
  type CommandResult
} from "@deepwrite/contracts";
import { createId } from "@deepwrite/shared";
import { app, safeStorage } from "electron";
import { join } from "node:path";
import { createSparkle, type Sparkle } from "electron-release-kit/main";
import { createCloudBackupFeature } from "../extras/cloud-backup/create-service";
import { createDesktopDeviceSync } from "../extras/device-sync";
import { AgentTeamConfigStore } from "./agent-team-config-store";
import { AppAlertStore } from "./app-alert-store";
import { AppearanceService } from "./appearance-service";
import { createExtrasAgentService } from "../extras/agents";
import { AgentTeamMarketplaceClient } from "../extras/agent-team-marketplace";
import { FeedbackClient } from "../extras/feedback";
import { GeneralSettingsStore } from "./general-settings-store";
import { VoiceService } from "./voice/voice-service";
import { ImageService } from "./image/image-service";
import { WebSearchService } from "./web-search/web-search-service";
import { testWebSearch } from "./web-search/web-search-tester";
import { imageSmokeOptions } from "./image/image-smoke-transport";
import { CoverRenderService } from "../extras/book-identity/cover-render-service";
import { voiceSmokeOptions } from "./smoke-voice-transport";
import { modelSmokeOptions } from "./smoke-model-config";
import { WeMediaAgentConfigStore } from "./wemedia-agent-config-store";
import { AcademicAgentConfigStore } from "./academic-agent-config-store";
import { LibraryAgentConfigStore } from "./library-agent-config-store";
import { LongAgentConfigStore } from "./long-agent-config-store";
import { MysteryAgentConfigStore } from "./mystery-agent-config-store";
import { MarketplaceClient } from "./marketplace-client";
import { ModelConfigStore } from "./model-config-store";
import { ModelUsageStore } from "./model-usage-store";
import { SoftwareTokenUsageReporter } from "./software-token-usage-reporter";
import type { StartupLog } from "./startup-log";
import { UpdateService } from "./update-service";
import { WorkspaceAgentConfigStore } from "./workspace-agent-config-store";
import { WorkspaceDirectoryStore } from "./workspace-directory-store";
import { installationDirectory } from "./installation-directory-guard";

interface DesktopServiceOptions {
  userDataPath: string;
  configurationPath?: string;
  appVersion: string;
  command: (command: CommandEnvelope) => Promise<CommandResult>;
  busy: () => boolean;
  installUpdate: () => void;
  confirmUpdateInstall: () => Promise<boolean>;
  cloudBackupWorkerPath?: string;
}

/**
 * macOS only. Sparkle's updater must start after the app is ready, and the
 * services stage runs before that: hand the instance over immediately, defer
 * init() to whenReady(). It reports why it is unavailable instead of throwing,
 * so the app still starts.
 */
function createMacSparkle(): Sparkle | undefined {
  if (process.platform !== "darwin") return undefined;
  // Custom UI: no Sparkle native window at all; download/extraction progress
  // is drawn in the in-app update dialog, and found / ready-to-install
  // questions are answered by update-service via acceptUpdate().
  const sparkle = createSparkle({ ui: "custom" });
  void app.whenReady().then(() => {
    sparkle.init();
  });
  return sparkle;
}

/** Construction has no network dependency; optional refreshes start separately. */
export function createDesktopServices(options: DesktopServiceOptions) {
  const { userDataPath, command } = options;
  const configurationPath = options.configurationPath ?? userDataPath;
  const modelConfigStore = new ModelConfigStore(configurationPath, {
    appVersion: options.appVersion,
    ...modelSmokeOptions()
  });
  const modelUsageStore = new ModelUsageStore(userDataPath);
  const workspaceDirectoryStore = new WorkspaceDirectoryStore(
    configurationPath,
    installationDirectory(process.execPath)
  );
  const workspaceDirectory = async () =>
    (await workspaceDirectoryStore.list()).path;
  const imageService = new ImageService(configurationPath, {
    usageDataPath: userDataPath,
    ...(process.env.DEEPWRITE_SMOKE === "1" ? imageSmokeOptions() : {})
  });
  const webSearchService = new WebSearchService(configurationPath, {
    secureStorage: safeStorage,
    keySources: modelConfigStore,
    tester: testWebSearch
  });
  const agentTeamConfigStore = new AgentTeamConfigStore(configurationPath);
  const marketplaceClient = new MarketplaceClient(configurationPath, {
    loadCatalogSnapshot: async () => {
      const id = createId("cmd_marketplace_index");
      const result = await command(
        CommandEnvelopeSchema.parse(
          createEnvelope("catalog.index", {}, { id, correlationId: id })
        )
      );
      if (result.status === "rejected") throw new Error(result.error.message);
      return CatalogIndexSnapshotSchema.parse(result.payload);
    },
    installPackage: async (input) => {
      const id = createId("cmd_marketplace_install");
      const result = await command(
        CommandEnvelopeSchema.parse(
          createEnvelope("catalog.installMarketplaceSkillContent", input, {
            id,
            correlationId: id
          })
        )
      );
      if (result.status === "rejected") throw new Error(result.error.message);
      return CatalogInstallMarketplaceSkillContentResultSchema.parse(
        result.payload
      );
    },
    installMaterial: async (input) => {
      const id = createId("cmd_marketplace_material_install");
      const result = await command(
        CommandEnvelopeSchema.parse(
          createEnvelope("catalog.installMarketplaceMaterial", input, {
            id,
            correlationId: id
          })
        )
      );
      if (result.status === "rejected") throw new Error(result.error.message);
      return MarketplaceMaterialInstallResultSchema.parse(result.payload);
    }
  });
  const macSparkle = createMacSparkle();
  return {
    imageService,
    webSearchService,
    coverRenderService: new CoverRenderService(command, imageService),
    modelConfigStore,
    modelUsageStore,
    softwareTokenUsageReporter: new SoftwareTokenUsageReporter(
      userDataPath,
      modelUsageStore
    ),
    workspaceAgentConfigStore: new WorkspaceAgentConfigStore(configurationPath),
    agentTeamConfigStore,
    libraryAgentConfigStore: new LibraryAgentConfigStore(configurationPath),
    longAgentConfigStore: new LongAgentConfigStore(configurationPath),
    wemediaAgentConfigStore: new WeMediaAgentConfigStore(configurationPath),
    academicAgentConfigStore: new AcademicAgentConfigStore(configurationPath),
    mysteryAgentConfigStore: new MysteryAgentConfigStore(configurationPath),
    extrasAgentService: createExtrasAgentService(configurationPath),
    workspaceDirectoryStore,
    appearanceService: new AppearanceService(configurationPath),
    generalSettingsStore: new GeneralSettingsStore(configurationPath),
    voiceService: new VoiceService(configurationPath, {
      usageDataPath: userDataPath,
      ...(process.env.DEEPWRITE_SMOKE === "1" ? voiceSmokeOptions() : {})
    }),
    updateService: new UpdateService(options.installUpdate, {
      installMarkerPath: join(userDataPath, "update-install.json"),
      confirmInstall: options.confirmUpdateInstall,
      ...(macSparkle ? { sparkle: macSparkle } : {})
    }),
    appAlertStore: new AppAlertStore(userDataPath),
    cloudBackupService: createCloudBackupFeature(
      userDataPath,
      workspaceDirectory,
      command,
      marketplaceClient.fetchBackup.bind(marketplaceClient),
      options.cloudBackupWorkerPath
    ),
    deviceSyncService: createDesktopDeviceSync(userDataPath, {
      workspaceDirectory,
      command,
      busy: options.busy,
      models: modelConfigStore,
      teams: agentTeamConfigStore
    }),
    marketplaceClient,
    agentTeamMarketplaceClient: new AgentTeamMarketplaceClient(
      marketplaceClient,
      agentTeamConfigStore
    ),
    feedbackClient: new FeedbackClient(marketplaceClient, {
      version: app.getVersion(),
      platform: process.platform
    })
  };
}

export function refreshDesktopServices(
  services: ReturnType<typeof createDesktopServices>,
  log: StartupLog
): void {
  void services.softwareTokenUsageReporter
    .reportAtStartup()
    .catch((error: unknown) => {
      log.write("usage-report.failed", { error });
    });
  void services.modelConfigStore.initialize().catch((error: unknown) => {
    log.write("model-config.failed", { error });
  });
  void services.modelConfigStore
    .list()
    .then((settings) =>
      services.modelUsageStore.syncConfiguredModels(settings.models)
    )
    .catch((error: unknown) => {
      log.write("model-usage.failed", { error });
    });
}
