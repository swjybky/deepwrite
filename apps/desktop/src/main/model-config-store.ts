import { stat } from "node:fs/promises";
import { join } from "node:path";
import { isNodeError } from "@deepwrite/shared/node";
import { withConfigurationLock } from "./configuration-lock";
import {
  ModelConfigInputSchema,
  ModelSettingsInputSchema,
  isDeepWriteSiteOfficialModel,
  type AgentProviderRuntimeConfig,
  type SyncedModelChange,
  type SyncModelEntry,
  type ModelConfigInput,
  type ModelSettings,
  type ModelSettingsInput,
  type WebSearchKeyImportModel
} from "@deepwrite/contracts";
import {
  DeepWriteFreeModelCatalogStore,
  type DeepWriteFreeModelCatalog
} from "./deepwrite-free-model-config";
import {
  ModelConfigPersistence,
  type ModelConfigState
} from "./model-config-persistence";
import {
  synchronizeState,
  toPublicSettings,
  withDeepWriteFreeApiKeys,
  type ModelConfigSnapshot
} from "./model-config-state";
import {
  editModelSettings,
  setFreeModelEnabled
} from "./model-config-mutations";
import {
  applySyncedModelChanges,
  customSyncEntries
} from "./model-config-sync";
import {
  decryptModelKey,
  resolveDraftModel,
  resolveSavedModel
} from "./model-config-runtime";

interface FreeModelCatalogReader {
  initialize(): Promise<void>;
  getCatalog(): Promise<DeepWriteFreeModelCatalog>;
  refreshCatalog?(): Promise<DeepWriteFreeModelCatalog>;
}

export interface ModelConfigStoreOptions {
  appVersion?: string;
  freeModelCatalog?: FreeModelCatalogReader;
}

interface CatalogRefreshOptions {
  refreshFree?: boolean;
  preloadedFreeCatalog?: DeepWriteFreeModelCatalog;
}

/** A saved model's decrypted key; for Main-internal reuse, never for IPC. */
export interface ModelKeySource {
  id: string;
  label: string;
  apiKey: string;
}

function publicSettings(state: ModelConfigSnapshot): ModelSettings {
  return toPublicSettings(state.settings, state.secrets, state.freeCatalog);
}

export class ModelConfigStore {
  private readonly persistence: ModelConfigPersistence;
  private readonly settingsPath: string;
  private readonly freeModelCatalog: FreeModelCatalogReader;
  private writeChain: Promise<void> = Promise.resolve();
  private pendingWrites = 0;
  private cached:
    | {
        fileFingerprint: string;
        freeCatalogKey: string;
        snapshot: ModelConfigSnapshot;
      }
    | undefined;

  constructor(userDataPath: string, options: ModelConfigStoreOptions = {}) {
    this.settingsPath = join(userDataPath, "config", "models.json");
    this.persistence = new ModelConfigPersistence(userDataPath);
    this.freeModelCatalog =
      options.freeModelCatalog ??
      new DeepWriteFreeModelCatalogStore(
        userDataPath,
        options.appVersion ? { appVersion: options.appVersion } : {}
      );
  }

  private async statFingerprint(): Promise<string> {
    try {
      const info = await stat(this.settingsPath, { bigint: true });
      return `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
    } catch (error: unknown) {
      if (isNodeError(error, "ENOENT")) return "ENOENT";
      throw error;
    }
  }

  private async readSnapshot(): Promise<ModelConfigSnapshot> {
    if (this.pendingWrites > 0) {
      await this.writeChain;
    }
    const [freeCatalog, fileFingerprint] = await Promise.all([
      this.freeModelCatalog.getCatalog(),
      this.statFingerprint()
    ]);
    const freeCatalogKey = JSON.stringify(freeCatalog);
    if (
      this.cached &&
      this.cached.fileFingerprint === fileFingerprint &&
      this.cached.freeCatalogKey === freeCatalogKey
    ) {
      return this.cached.snapshot;
    }
    return this.update({ preloadedFreeCatalog: freeCatalog });
  }

  async initialize(): Promise<void> {
    await this.freeModelCatalog.initialize();
    await this.update();
  }

  async list(): Promise<ModelSettings> {
    return publicSettings(await this.readSnapshot());
  }

  async refreshFreeModels(): Promise<ModelSettings> {
    return publicSettings(await this.update({ refreshFree: true }));
  }

  async setFreeModelEnabled(
    modelId: string,
    enabled: boolean
  ): Promise<ModelSettings> {
    return publicSettings(
      await this.update({}, (state) =>
        setFreeModelEnabled(state, modelId, enabled)
      )
    );
  }

  async save(rawInput: ModelSettingsInput): Promise<ModelSettings> {
    const input = ModelSettingsInputSchema.parse(rawInput);
    return publicSettings(
      await this.update({}, (state) => editModelSettings(input, state))
    );
  }

  async disableDeveloperRole(
    modelId: string,
    expected?: {
      provider: string;
      modelId: string;
      api: string;
      baseUrl: string;
    }
  ): Promise<ModelSettings | undefined> {
    const trimmedId = modelId.trim();
    if (!trimmedId) return undefined;
    const snapshot = await this.runOperation({}, (prepared) => {
      const index = prepared.settings.models.findIndex(
        (model) =>
          !model.managedBy &&
          !isDeepWriteSiteOfficialModel(model) &&
          model.id === trimmedId
      );
      if (index < 0) {
        return undefined;
      }
      const current = prepared.settings.models[index]!;
      if (current.supportsDeveloperRole !== undefined) {
        return undefined;
      }
      if (
        expected &&
        (current.provider !== expected.provider ||
          current.modelId !== expected.modelId ||
          current.api !== expected.api ||
          current.baseUrl !== expected.baseUrl)
      ) {
        return undefined;
      }
      const nextModels = [...prepared.settings.models];
      nextModels[index] = {
        ...current,
        supportsDeveloperRole: false
      };
      return {
        settings: { ...prepared.settings, models: nextModels },
        secrets: prepared.secrets
      };
    });
    return snapshot ? publicSettings(snapshot) : undefined;
  }

  async listSyncModels(): Promise<SyncModelEntry[]> {
    const { settings, secrets } = await this.readSnapshot();
    return customSyncEntries(settings.models, secrets);
  }

  async applySyncedModels(changes: SyncedModelChange[]): Promise<void> {
    await this.update({}, (state) => applySyncedModelChanges(state, changes));
  }

  async resolve(
    modelId?: string,
    purpose?: "session"
  ): Promise<AgentProviderRuntimeConfig | undefined> {
    return resolveSavedModel(await this.readSnapshot(), modelId, purpose);
  }

  async resolveDraft(
    rawModel: ModelConfigInput
  ): Promise<AgentProviderRuntimeConfig> {
    const model = ModelConfigInputSchema.parse(rawModel);
    return resolveDraftModel(model, await this.readSnapshot());
  }

  async resolveDraftApiKey(input: {
    id?: string;
    apiKey?: string;
    clearApiKey?: boolean;
  }): Promise<string> {
    const provided = input.apiKey?.trim() ?? "";
    if (provided) return provided;
    if (input.clearApiKey || !input.id?.trim()) return "";
    if (this.pendingWrites > 0) {
      await this.writeChain;
    }
    const fileFingerprint = await this.statFingerprint();
    if (this.cached && this.cached.fileFingerprint === fileFingerprint) {
      return decryptModelKey(
        this.cached.snapshot.secrets.encryptedApiKeys[input.id.trim()]
      );
    }
    const { secrets } = await this.persistence.read();
    return decryptModelKey(secrets.encryptedApiKeys[input.id.trim()]);
  }

  /**
   * Saved models that match and hold a readable key. Models whose key cannot
   * be decrypted are left out, as nothing could use them anyway.
   */
  async listKeySources(
    match: (model: WebSearchKeyImportModel) => boolean
  ): Promise<ModelKeySource[]> {
    if (this.pendingWrites > 0) {
      await this.writeChain;
    }
    const fileFingerprint = await this.statFingerprint();
    const { settings, secrets } =
      this.cached && this.cached.fileFingerprint === fileFingerprint
        ? this.cached.snapshot
        : await this.persistence.read();
    const sources: ModelKeySource[] = [];
    for (const model of settings.models) {
      const encrypted = secrets.encryptedApiKeys[model.id];
      if (
        !match({
          id: model.id,
          provider: model.provider,
          baseUrl: model.baseUrl,
          managedBy: model.managedBy,
          hasApiKey: Boolean(encrypted)
        })
      )
        continue;
      try {
        const apiKey = decryptModelKey(encrypted);
        if (apiKey) sources.push({ id: model.id, label: model.label, apiKey });
      } catch {
        continue;
      }
    }
    return sources;
  }

  private async update(
    options: CatalogRefreshOptions = {},
    mutate?: (state: ModelConfigSnapshot) => ModelConfigState
  ): Promise<ModelConfigSnapshot> {
    return (await this.runOperation(
      options,
      (prepared) => (mutate ? mutate(prepared) : prepared),
      Boolean(mutate)
    ))!;
  }

  private async runOperation(
    options: CatalogRefreshOptions,
    mutate: (state: ModelConfigSnapshot) => ModelConfigState | undefined,
    forceWrite = true
  ): Promise<ModelConfigSnapshot | undefined> {
    this.pendingWrites += 1;
    const operation = this.writeChain.then(async () => {
      const freeCatalog =
        options.refreshFree && this.freeModelCatalog.refreshCatalog
          ? await this.freeModelCatalog.refreshCatalog()
          : (options.preloadedFreeCatalog ??
            (await this.freeModelCatalog.getCatalog()));
      return withConfigurationLock(this.settingsPath, async () => {
        const { state: stored, needsMigrationWrite } =
          await this.persistence.readWithStatus();
        const prepared: ModelConfigSnapshot = {
          ...stored,
          freeCatalog,
          secrets: withDeepWriteFreeApiKeys(freeCatalog, stored.secrets)
        };
        const requested = mutate(prepared);
        if (!requested) return undefined;
        const [settings, secrets] = synchronizeState(
          requested.settings,
          requested.secrets,
          freeCatalog
        );
        const changed =
          forceWrite ||
          needsMigrationWrite ||
          JSON.stringify(stored.settings) !== JSON.stringify(settings) ||
          JSON.stringify(stored.secrets) !== JSON.stringify(secrets);
        if (changed) {
          // Every mutation and catalog refresh uses the same atomic commit.
          await this.persistence.write({ settings, secrets });
        }
        const snapshot: ModelConfigSnapshot = {
          settings,
          secrets,
          freeCatalog
        };
        this.cached = {
          fileFingerprint: await this.statFingerprint(),
          freeCatalogKey: JSON.stringify(freeCatalog),
          snapshot
        };
        return snapshot;
      });
    });
    // Failed operations must not poison later saves, and may not publish state.
    this.writeChain = operation.then(
      () => undefined,
      () => undefined
    );
    try {
      return await operation;
    } finally {
      this.pendingWrites -= 1;
    }
  }
}
