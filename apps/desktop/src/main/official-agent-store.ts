import { readFileSync } from "node:fs";
import { join } from "node:path";
import { safeStorage } from "electron";
import {
  DEFAULT_OFFICIAL_AGENT_GATEWAY_URL,
  OfficialAgentConfigStateSchema,
  OfficialAgentModelSchema,
  OfficialAgentQuotaSchema,
  type OfficialAgentConfigState,
  type OfficialAgentConnectionStatus,
  type OfficialAgentModel,
  type OfficialAgentQuota
} from "@deepwrite/contracts";
import { isRecord } from "@deepwrite/shared";
import { isNodeError, writeJsonAtomic } from "@deepwrite/shared/node";

export type OfficialAgentErrorCode =
  | "encryption_unavailable"
  | "invalid_gateway_url"
  | "invalid_api_key"
  | "missing_api_key"
  | "decrypt_failed"
  | "model_disabled"
  | "work_busy"
  | "work_required"
  | "gateway_unreachable"
  | "gateway_auth_failed"
  | "gateway_request_failed"
  | "untrusted_frame"
  | "operation_failed";

export class OfficialAgentConfigError extends Error {
  constructor(
    readonly code: OfficialAgentErrorCode,
    message: string
  ) {
    super(message);
    this.name = "OfficialAgentConfigError";
  }
}

export interface OfficialAgentSecureStorage {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export interface OfficialAgentStoreOptions {
  secureStorage?: OfficialAgentSecureStorage;
  defaultGatewayUrl?: string;
}

export interface OfficialAgentSnapshotPatch {
  gatewayUrl?: string;
  disabledModelIds?: string[];
  models?: OfficialAgentModel[];
  modelsFetchedAt?: string | undefined;
  quota?: OfficialAgentQuota | null;
  quotaQueriedAt?: string | undefined;
  keyName?: string | undefined;
  tenantId?: string | undefined;
  maxConcurrentRuns?: number | undefined;
  connectionStatus?: OfficialAgentConnectionStatus;
  latencyMs?: number | undefined;
  lastError?: string | undefined;
}

interface OfficialAgentDiskRecord {
  version: 1;
  gatewayUrl: string;
  encryptedApiKey?: string;
  disabledModelIds: string[];
  models: OfficialAgentModel[];
  modelsFetchedAt?: string;
  quota: OfficialAgentQuota | null;
  quotaQueriedAt?: string;
  keyName?: string;
  tenantId?: string;
  maxConcurrentRuns?: number;
}

interface OfficialAgentRuntimeState {
  connectionStatus: OfficialAgentConnectionStatus;
  latencyMs?: number | undefined;
  lastError?: string | undefined;
}

const DECRYPT_FAILED_MESSAGE =
  "已保存的官方智能体 API Key 无法解密，请重新输入并保存。";
const ENCRYPTION_UNAVAILABLE_READ_MESSAGE =
  "当前系统安全存储不可用，无法读取已保存的官方智能体 API Key，请检查系统密钥链后重新保存。";

function parseIsoTimestamp(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  return Number.isNaN(Date.parse(value)) ? undefined : value;
}

function parseModels(value: unknown): OfficialAgentModel[] {
  if (!Array.isArray(value)) return [];
  const models: OfficialAgentModel[] = [];
  for (const item of value) {
    const parsed = OfficialAgentModelSchema.safeParse(item);
    if (parsed.success) models.push(parsed.data);
  }
  return models;
}

function parseQuota(value: unknown): OfficialAgentQuota | null {
  if (value === null || value === undefined) return null;
  const parsed = OfficialAgentQuotaSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function normalizeOfficialAgentGatewayUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new OfficialAgentConfigError(
      "invalid_gateway_url",
      "官方智能体网关地址无效，请填写 http:// 或 https:// 开头的有效地址。"
    );
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new OfficialAgentConfigError(
      "invalid_gateway_url",
      "官方智能体网关地址仅支持 http:// 或 https:// 协议。"
    );
  }
  return trimmed.replace(/\/+$/u, "");
}

export function defaultOfficialAgentGatewayUrl(): string {
  const configured =
    process.env.DEEPWRITE_OFFICIAL_AGENT_GATEWAY_URL?.trim() ||
    DEFAULT_OFFICIAL_AGENT_GATEWAY_URL;
  try {
    return normalizeOfficialAgentGatewayUrl(configured);
  } catch {
    return DEFAULT_OFFICIAL_AGENT_GATEWAY_URL;
  }
}

export function officialAgentWsUrl(gatewayUrl: string): string {
  const normalized = normalizeOfficialAgentGatewayUrl(gatewayUrl);
  const wsBase = normalized.replace(/^http(s?):\/\//iu, "ws$1://");
  return `${wsBase}/v1/ws`;
}

function dedupeStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

export class OfficialAgentStore {
  private readonly filePath: string;
  private readonly secureStorage: OfficialAgentSecureStorage;
  private readonly fallbackGatewayUrl: string;
  private readonly listeners = new Set<
    (state: OfficialAgentConfigState) => void
  >();
  private writeChain: Promise<void> = Promise.resolve();
  private loaded = false;
  private keyUnreadable = false;
  private disk: OfficialAgentDiskRecord;
  private runtime: OfficialAgentRuntimeState = {
    connectionStatus: "disconnected"
  };

  constructor(userDataPath: string, options: OfficialAgentStoreOptions = {}) {
    this.filePath = join(userDataPath, "official-agent.json");
    this.secureStorage = options.secureStorage ?? safeStorage;
    this.fallbackGatewayUrl = options.defaultGatewayUrl
      ? normalizeOfficialAgentGatewayUrl(options.defaultGatewayUrl)
      : defaultOfficialAgentGatewayUrl();
    this.disk = {
      version: 1,
      gatewayUrl: this.fallbackGatewayUrl,
      disabledModelIds: [],
      models: [],
      quota: null
    };
  }

  get path(): string {
    return this.filePath;
  }

  isEncryptionAvailable(): boolean {
    try {
      return this.secureStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  private ensureLoadedSync(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const rawText = readFileSync(this.filePath, "utf8");
      const rawJson = JSON.parse(rawText) as unknown;
      if (!isRecord(rawJson)) {
        return;
      }
      let gatewayUrl = this.fallbackGatewayUrl;
      if (typeof rawJson.gatewayUrl === "string") {
        try {
          gatewayUrl = normalizeOfficialAgentGatewayUrl(rawJson.gatewayUrl);
        } catch {
          gatewayUrl = this.fallbackGatewayUrl;
        }
      }
      const encryptedApiKey =
        typeof rawJson.encryptedApiKey === "string" &&
        rawJson.encryptedApiKey.length > 0
          ? rawJson.encryptedApiKey
          : undefined;
      const disabledModelIds = Array.isArray(rawJson.disabledModelIds)
        ? dedupeStrings(
            rawJson.disabledModelIds.filter(
              (item): item is string => typeof item === "string"
            )
          )
        : [];
      const models = parseModels(rawJson.models);
      const modelsFetchedAt = parseIsoTimestamp(rawJson.modelsFetchedAt);
      const quota = parseQuota(rawJson.quota);
      const quotaQueriedAt = parseIsoTimestamp(rawJson.quotaQueriedAt);
      const keyName =
        typeof rawJson.keyName === "string" && rawJson.keyName.length > 0
          ? rawJson.keyName
          : undefined;
      const tenantId =
        typeof rawJson.tenantId === "string" && rawJson.tenantId.length > 0
          ? rawJson.tenantId
          : undefined;
      const maxConcurrentRuns =
        typeof rawJson.maxConcurrentRuns === "number" &&
        Number.isInteger(rawJson.maxConcurrentRuns) &&
        rawJson.maxConcurrentRuns > 0
          ? rawJson.maxConcurrentRuns
          : undefined;
      this.disk = {
        version: 1,
        gatewayUrl,
        ...(encryptedApiKey ? { encryptedApiKey } : {}),
        disabledModelIds,
        models,
        ...(modelsFetchedAt ? { modelsFetchedAt } : {}),
        quota,
        ...(quotaQueriedAt ? { quotaQueriedAt } : {}),
        ...(keyName ? { keyName } : {}),
        ...(tenantId ? { tenantId } : {}),
        ...(maxConcurrentRuns ? { maxConcurrentRuns } : {})
      };
      if (this.disk.encryptedApiKey) {
        this.verifyStoredKeyReadable();
      }
    } catch (error) {
      if (isNodeError(error, "ENOENT")) return;
      this.runtime.lastError = "官方智能体配置文件损坏，已回退为默认配置。";
    }
  }

  private verifyStoredKeyReadable(): string | undefined {
    const encrypted = this.disk.encryptedApiKey;
    if (!encrypted) {
      this.keyUnreadable = false;
      return undefined;
    }
    if (!this.isEncryptionAvailable()) {
      this.keyUnreadable = true;
      this.runtime.connectionStatus = "disconnected";
      this.runtime.lastError = ENCRYPTION_UNAVAILABLE_READ_MESSAGE;
      return undefined;
    }
    try {
      const decrypted = this.secureStorage
        .decryptString(Buffer.from(encrypted, "base64"))
        .trim();
      if (!decrypted) {
        this.keyUnreadable = true;
        this.runtime.connectionStatus = "disconnected";
        this.runtime.lastError = DECRYPT_FAILED_MESSAGE;
        return undefined;
      }
      this.keyUnreadable = false;
      return decrypted;
    } catch {
      this.keyUnreadable = true;
      this.runtime.connectionStatus = "disconnected";
      this.runtime.lastError = DECRYPT_FAILED_MESSAGE;
      return undefined;
    }
  }

  private buildState(): OfficialAgentConfigState {
    return OfficialAgentConfigStateSchema.parse({
      gatewayUrl: this.disk.gatewayUrl,
      hasApiKey: Boolean(this.disk.encryptedApiKey) && !this.keyUnreadable,
      ...(this.disk.keyName ? { keyName: this.disk.keyName } : {}),
      ...(this.disk.tenantId ? { tenantId: this.disk.tenantId } : {}),
      ...(this.disk.maxConcurrentRuns
        ? { maxConcurrentRuns: this.disk.maxConcurrentRuns }
        : {}),
      quota: this.disk.quota,
      ...(this.disk.quotaQueriedAt
        ? { quotaQueriedAt: this.disk.quotaQueriedAt }
        : {}),
      models: this.disk.models,
      disabledModelIds: this.disk.disabledModelIds,
      ...(this.disk.modelsFetchedAt
        ? { modelsFetchedAt: this.disk.modelsFetchedAt }
        : {}),
      connectionStatus: this.runtime.connectionStatus,
      ...(this.runtime.latencyMs !== undefined
        ? { latencyMs: Math.max(0, Math.round(this.runtime.latencyMs)) }
        : {}),
      ...(this.runtime.lastError ? { lastError: this.runtime.lastError } : {})
    });
  }

  private emitChange(): OfficialAgentConfigState {
    const state = this.buildState();
    for (const listener of this.listeners) {
      try {
        listener(state);
      } catch {
        // Isolate listener failures from state updates.
      }
    }
    return state;
  }

  private enqueueWrite(task: () => Promise<OfficialAgentConfigState>) {
    const result = this.writeChain.then(task, task);
    this.writeChain = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  private async persistDisk(nextDisk: OfficialAgentDiskRecord): Promise<void> {
    await writeJsonAtomic(this.filePath, nextDisk, { mode: 0o600 });
    this.disk = nextDisk;
  }

  getStateSync(): OfficialAgentConfigState {
    this.ensureLoadedSync();
    return this.buildState();
  }

  hasApiKeySync(): boolean {
    this.ensureLoadedSync();
    return Boolean(this.disk.encryptedApiKey) && !this.keyUnreadable;
  }

  async getState(): Promise<OfficialAgentConfigState> {
    await this.writeChain;
    this.ensureLoadedSync();
    return this.buildState();
  }

  async resolveApiKey(): Promise<string | undefined> {
    await this.writeChain;
    this.ensureLoadedSync();
    const hadUnreadable = this.keyUnreadable;
    const prevError = this.runtime.lastError;
    const decrypted = this.verifyStoredKeyReadable();
    if (
      this.keyUnreadable !== hadUnreadable ||
      this.runtime.lastError !== prevError
    ) {
      this.emitChange();
    }
    return decrypted;
  }

  async saveGatewayUrl(url: string): Promise<OfficialAgentConfigState> {
    const normalized = normalizeOfficialAgentGatewayUrl(url);
    return this.enqueueWrite(async () => {
      this.ensureLoadedSync();
      const nextDisk: OfficialAgentDiskRecord = {
        ...this.disk,
        gatewayUrl: normalized
      };
      await this.persistDisk(nextDisk);
      return this.emitChange();
    });
  }

  async saveApiKey(apiKey: string): Promise<OfficialAgentConfigState> {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      throw new OfficialAgentConfigError(
        "invalid_api_key",
        "请输入有效的官方智能体 API Key。"
      );
    }
    if (!this.isEncryptionAvailable()) {
      throw new OfficialAgentConfigError(
        "encryption_unavailable",
        "当前系统安全存储不可用，DeepWrite 不会把官方智能体 API Key 以明文写入磁盘。"
      );
    }
    let encryptedApiKey: string;
    try {
      encryptedApiKey = this.secureStorage
        .encryptString(trimmed)
        .toString("base64");
    } catch {
      throw new OfficialAgentConfigError(
        "encryption_unavailable",
        "使用系统安全存储加密官方智能体 API Key 失败，未写入磁盘。"
      );
    }
    return this.enqueueWrite(async () => {
      this.ensureLoadedSync();
      const nextDisk: OfficialAgentDiskRecord = {
        ...this.disk,
        encryptedApiKey
      };
      await this.persistDisk(nextDisk);
      this.keyUnreadable = false;
      this.runtime.lastError = undefined;
      return this.emitChange();
    });
  }

  async clearApiKey(): Promise<OfficialAgentConfigState> {
    return this.enqueueWrite(async () => {
      this.ensureLoadedSync();
      const {
        encryptedApiKey: _encryptedApiKey,
        keyName: _keyName,
        tenantId: _tenantId,
        maxConcurrentRuns: _maxConcurrentRuns,
        quotaQueriedAt: _quotaQueriedAt,
        ...rest
      } = this.disk;
      const nextDisk: OfficialAgentDiskRecord = {
        ...rest,
        quota: null
      };
      await this.persistDisk(nextDisk);
      this.keyUnreadable = false;
      this.runtime = {
        connectionStatus: "disconnected"
      };
      return this.emitChange();
    });
  }

  async setModelEnabled(
    modelId: string,
    enabled: boolean
  ): Promise<OfficialAgentConfigState> {
    const trimmed = modelId.trim();
    if (!trimmed) {
      throw new OfficialAgentConfigError(
        "operation_failed",
        "模型 ID 不能为空。"
      );
    }
    return this.enqueueWrite(async () => {
      this.ensureLoadedSync();
      const nextDisabled = new Set(this.disk.disabledModelIds);
      if (enabled) {
        nextDisabled.delete(trimmed);
      } else {
        nextDisabled.add(trimmed);
      }
      const nextDisk: OfficialAgentDiskRecord = {
        ...this.disk,
        disabledModelIds: [...nextDisabled]
      };
      await this.persistDisk(nextDisk);
      return this.emitChange();
    });
  }

  async updateSnapshot(
    patch: OfficialAgentSnapshotPatch
  ): Promise<OfficialAgentConfigState> {
    return this.enqueueWrite(async () => {
      this.ensureLoadedSync();
      let diskDirty = false;
      const nextDisk: OfficialAgentDiskRecord = { ...this.disk };

      if (patch.gatewayUrl !== undefined) {
        nextDisk.gatewayUrl = normalizeOfficialAgentGatewayUrl(
          patch.gatewayUrl
        );
        diskDirty = true;
      }
      if (patch.disabledModelIds !== undefined) {
        nextDisk.disabledModelIds = dedupeStrings(patch.disabledModelIds);
        diskDirty = true;
      }
      if (patch.models !== undefined) {
        nextDisk.models = patch.models.map((model) =>
          OfficialAgentModelSchema.parse(model)
        );
        diskDirty = true;
      }
      if ("modelsFetchedAt" in patch) {
        if (patch.modelsFetchedAt) {
          nextDisk.modelsFetchedAt = patch.modelsFetchedAt;
        } else {
          delete nextDisk.modelsFetchedAt;
        }
        diskDirty = true;
      }
      if ("quota" in patch) {
        nextDisk.quota = patch.quota
          ? OfficialAgentQuotaSchema.parse(patch.quota)
          : null;
        diskDirty = true;
      }
      if ("quotaQueriedAt" in patch) {
        if (patch.quotaQueriedAt) {
          nextDisk.quotaQueriedAt = patch.quotaQueriedAt;
        } else {
          delete nextDisk.quotaQueriedAt;
        }
        diskDirty = true;
      }
      if ("keyName" in patch) {
        if (patch.keyName) {
          nextDisk.keyName = patch.keyName;
        } else {
          delete nextDisk.keyName;
        }
        diskDirty = true;
      }
      if ("tenantId" in patch) {
        if (patch.tenantId) {
          nextDisk.tenantId = patch.tenantId;
        } else {
          delete nextDisk.tenantId;
        }
        diskDirty = true;
      }
      if ("maxConcurrentRuns" in patch) {
        if (
          typeof patch.maxConcurrentRuns === "number" &&
          patch.maxConcurrentRuns > 0
        ) {
          nextDisk.maxConcurrentRuns = Math.round(patch.maxConcurrentRuns);
        } else {
          delete nextDisk.maxConcurrentRuns;
        }
        diskDirty = true;
      }

      if (diskDirty) {
        await this.persistDisk(nextDisk);
      }

      if (patch.connectionStatus !== undefined) {
        this.runtime.connectionStatus = patch.connectionStatus;
      }
      if ("latencyMs" in patch) {
        this.runtime.latencyMs =
          patch.latencyMs === undefined
            ? undefined
            : Math.max(0, Math.round(patch.latencyMs));
      }
      if ("lastError" in patch) {
        this.runtime.lastError = patch.lastError || undefined;
      }

      return this.emitChange();
    });
  }

  onChange(listener: (state: OfficialAgentConfigState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
