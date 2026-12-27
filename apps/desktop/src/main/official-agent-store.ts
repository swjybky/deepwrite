import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  OfficialAgentConfigStateSchema,
  OfficialAgentHostSchema,
  OfficialAgentModelQuotaSummarySchema,
  OfficialAgentTransferPolicySchema,
  OfficialAgentWalletSchema,
  OfficialAgentWorkHostBindingSchema,
  type OfficialAgentConfigState,
  type OfficialAgentConnectionStatus,
  type OfficialAgentConnectionErrorCode,
  type OfficialAgentHost,
  type OfficialAgentModel,
  type OfficialAgentModelQuotaSummary,
  type OfficialAgentOverview,
  type OfficialAgentSelectedHostUnavailableReason,
  type OfficialAgentTransferPolicy,
  type OfficialAgentWallet,
  type OfficialAgentWorkHostBinding
} from "@deepwrite/contracts";
import { isRecord, nowIso } from "@deepwrite/shared";
import { isNodeError, writeJsonAtomic } from "@deepwrite/shared/node";

export type OfficialAgentErrorCode =
  | "missing_site_api_key"
  | "invalid_api_key"
  | "no_host_selected"
  | "host_not_found"
  | "host_disabled"
  | "host_maintenance"
  | "host_offline"
  | "model_not_found"
  | "model_not_agent_host"
  | "model_pricing_unavailable"
  | "site_insufficient_balance"
  | "no_available_agent_host"
  | "all_projects_busy"
  | "model_disabled"
  | "work_busy"
  | "work_required"
  | "transfer_disabled"
  | "invalid_amount"
  | "below_min_transfer"
  | "above_max_transfer"
  | "unlimited_key_not_transferable"
  | "insufficient_model_balance"
  | "key_in_use"
  | "idempotency_conflict"
  | "project_in_use"
  | "invalid_work_id"
  | "host_proxy_failed"
  | "session_token_failed"
  | "site_unavailable"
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

export interface OfficialAgentSnapshotPatch {
  selectedHostId?: string | null;
  selectedHostUnavailableReason?:
    OfficialAgentSelectedHostUnavailableReason | undefined;
  disabledModelIds?: string[];
  workHostBindings?: Record<string, OfficialAgentWorkHostBinding>;
  keyName?: string | undefined;
  tenantId?: string | undefined;
  modelQuota?: OfficialAgentModelQuotaSummary | null;
  wallet?: OfficialAgentWallet | null;
  transferPolicy?: OfficialAgentTransferPolicy | null;
  hosts?: OfficialAgentHost[];
  overviewFetchedAt?: string | undefined;
  connectionStatus?: OfficialAgentConnectionStatus;
  latencyMs?: number | undefined;
  lastError?: string | undefined;
  lastErrorCode?: OfficialAgentConnectionErrorCode | undefined;
}

interface OfficialAgentDiskRecordV2 {
  version: 2;
  selectedHostId: string | null;
  workHostBindings: Record<string, OfficialAgentWorkHostBinding>;
  disabledModelIds: string[];
  keyName?: string | undefined;
  tenantId?: string | undefined;
  modelQuota: OfficialAgentModelQuotaSummary | null;
  wallet: OfficialAgentWallet | null;
  transferPolicy: OfficialAgentTransferPolicy | null;
  hosts: OfficialAgentHost[];
  overviewFetchedAt?: string | undefined;
}

interface OfficialAgentRuntimeState {
  hasSiteApiKey: boolean;
  selectedHostUnavailableReason?:
    OfficialAgentSelectedHostUnavailableReason | undefined;
  connectionStatus: OfficialAgentConnectionStatus;
  latencyMs?: number | undefined;
  lastError?: string | undefined;
  lastErrorCode?: OfficialAgentConnectionErrorCode | undefined;
}

export interface ResolvedOfficialAgentHostSelection {
  selectedHostId: string | null;
  unavailableReason?: OfficialAgentSelectedHostUnavailableReason;
  shouldPersistPreferredHost: boolean;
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

function parseIsoTimestamp(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  return Number.isNaN(Date.parse(value)) ? undefined : value;
}

function parseHosts(value: unknown): OfficialAgentHost[] {
  if (!Array.isArray(value)) return [];
  const hosts: OfficialAgentHost[] = [];
  for (const item of value) {
    const parsed = OfficialAgentHostSchema.safeParse(item);
    if (parsed.success) hosts.push(parsed.data);
  }
  return hosts;
}

function parseWorkHostBindings(
  value: unknown
): Record<string, OfficialAgentWorkHostBinding> {
  if (!isRecord(value)) return {};
  const result: Record<string, OfficialAgentWorkHostBinding> = {};
  for (const [workId, rawBinding] of Object.entries(value)) {
    const trimmedWorkId = workId.trim();
    if (!trimmedWorkId) continue;
    const parsed = OfficialAgentWorkHostBindingSchema.safeParse(rawBinding);
    if (parsed.success) {
      result[trimmedWorkId] = parsed.data;
    }
  }
  return result;
}

function unavailableReasonForHost(
  host: OfficialAgentHost
): OfficialAgentSelectedHostUnavailableReason | undefined {
  if (host.selectable) return undefined;
  return host.maintenanceMode ? "maintenance" : "offline";
}

/**
 * Resolves the active host according to Section 5.6 priority:
 * 1. Local remembered `selectedHostId` (kept with unavailableReason if offline/maintenance;
 *    never silently switched away so user doesn't lose track of per-host cloud sessions).
 * 2. Server remembered `lastSelectedHostId` when local has no selection (or local host was removed).
 * 3. First `selectable === true` host in order, auto-persisting preference.
 */
export function resolveOfficialAgentHostSelection(
  localSelectedHostId: string | null,
  serverLastSelectedHostId: string | null,
  hosts: readonly OfficialAgentHost[]
): ResolvedOfficialAgentHostSelection {
  const findHost = (id: string | null) =>
    id ? hosts.find((host) => host.id === id) : undefined;
  const firstSelectable = hosts.find((host) => host.selectable);

  if (localSelectedHostId) {
    const localHost = findHost(localSelectedHostId);
    if (localHost) {
      const reason = unavailableReasonForHost(localHost);
      return {
        selectedHostId: localHost.id,
        ...(reason ? { unavailableReason: reason } : {}),
        shouldPersistPreferredHost: false
      };
    }
    const serverHost = findHost(serverLastSelectedHostId);
    if (serverHost?.selectable) {
      return {
        selectedHostId: serverHost.id,
        shouldPersistPreferredHost: false
      };
    }
    if (firstSelectable) {
      return {
        selectedHostId: firstSelectable.id,
        shouldPersistPreferredHost: true
      };
    }
    return {
      selectedHostId: localSelectedHostId,
      unavailableReason: "missing",
      shouldPersistPreferredHost: false
    };
  }

  if (serverLastSelectedHostId) {
    const serverHost = findHost(serverLastSelectedHostId);
    if (serverHost) {
      const reason = unavailableReasonForHost(serverHost);
      return {
        selectedHostId: serverHost.id,
        ...(reason ? { unavailableReason: reason } : {}),
        shouldPersistPreferredHost: false
      };
    }
  }

  if (firstSelectable) {
    return {
      selectedHostId: firstSelectable.id,
      shouldPersistPreferredHost: true
    };
  }

  return {
    selectedHostId: null,
    shouldPersistPreferredHost: false
  };
}

export class OfficialAgentStore {
  private readonly filePath: string;
  private readonly listeners = new Set<
    (state: OfficialAgentConfigState) => void
  >();
  private writeChain: Promise<void> = Promise.resolve();
  private loaded = false;
  private migratedFromLegacy = false;
  private disk: OfficialAgentDiskRecordV2;
  private runtime: OfficialAgentRuntimeState = {
    hasSiteApiKey: false,
    connectionStatus: "disconnected"
  };

  constructor(userDataPath: string) {
    this.filePath = join(userDataPath, "official-agent.json");
    this.disk = this.defaultDisk();
  }

  get path(): string {
    return this.filePath;
  }

  private defaultDisk(): OfficialAgentDiskRecordV2 {
    return {
      version: 2,
      selectedHostId: null,
      workHostBindings: {},
      disabledModelIds: [],
      modelQuota: null,
      wallet: null,
      transferPolicy: null,
      hosts: []
    };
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

      const disabledModelIds = Array.isArray(rawJson.disabledModelIds)
        ? dedupeStrings(
            rawJson.disabledModelIds.filter(
              (item): item is string => typeof item === "string"
            )
          )
        : [];

      const isLegacyV1 =
        rawJson.version !== 2 ||
        "gatewayUrl" in rawJson ||
        "encryptedApiKey" in rawJson ||
        "quota" in rawJson;

      if (rawJson.version !== 2) {
        // Smooth upgrade from v1 (direct gatewayUrl + separate encryptedApiKey):
        // preserve disabledModelIds, drop legacy gateway credentials & cached models.
        this.disk = {
          version: 2,
          selectedHostId:
            typeof rawJson.selectedHostId === "string" &&
            rawJson.selectedHostId.trim()
              ? rawJson.selectedHostId.trim()
              : null,
          workHostBindings: parseWorkHostBindings(rawJson.workHostBindings),
          disabledModelIds,
          modelQuota: null,
          wallet: null,
          transferPolicy: null,
          hosts: []
        };
        this.migratedFromLegacy = true;
        return;
      }

      const selectedHostId =
        typeof rawJson.selectedHostId === "string" &&
        rawJson.selectedHostId.trim()
          ? rawJson.selectedHostId.trim()
          : null;
      const workHostBindings = parseWorkHostBindings(rawJson.workHostBindings);
      const hosts = parseHosts(rawJson.hosts);
      const modelQuotaParsed = OfficialAgentModelQuotaSummarySchema.safeParse(
        rawJson.modelQuota
      );
      const walletParsed = OfficialAgentWalletSchema.safeParse(rawJson.wallet);
      const transferPolicyParsed = OfficialAgentTransferPolicySchema.safeParse(
        rawJson.transferPolicy
      );
      const keyName =
        typeof rawJson.keyName === "string" && rawJson.keyName.length > 0
          ? rawJson.keyName
          : undefined;
      const tenantId =
        typeof rawJson.tenantId === "string" && rawJson.tenantId.length > 0
          ? rawJson.tenantId
          : undefined;
      const overviewFetchedAt = parseIsoTimestamp(rawJson.overviewFetchedAt);

      this.disk = {
        version: 2,
        selectedHostId,
        workHostBindings,
        disabledModelIds,
        ...(keyName ? { keyName } : {}),
        ...(tenantId ? { tenantId } : {}),
        modelQuota: modelQuotaParsed.success ? modelQuotaParsed.data : null,
        wallet: walletParsed.success ? walletParsed.data : null,
        transferPolicy: transferPolicyParsed.success
          ? transferPolicyParsed.data
          : null,
        hosts,
        ...(overviewFetchedAt ? { overviewFetchedAt } : {})
      };

      if (isLegacyV1) {
        this.migratedFromLegacy = true;
      }

      if (selectedHostId && hosts.length > 0) {
        const match = hosts.find((host) => host.id === selectedHostId);
        if (!match) {
          this.runtime.selectedHostUnavailableReason = "missing";
        } else {
          this.runtime.selectedHostUnavailableReason =
            unavailableReasonForHost(match);
        }
      }
    } catch (error) {
      if (isNodeError(error, "ENOENT")) return;
      this.runtime.lastError = "官方智能体配置文件损坏，已回退为默认配置。";
    }
  }

  private deriveSelectedHostModels(): OfficialAgentModel[] {
    if (!this.disk.selectedHostId) return [];
    const selectedHost = this.disk.hosts.find(
      (host) => host.id === this.disk.selectedHostId
    );
    if (!selectedHost || !selectedHost.selectable) return [];
    return selectedHost.models;
  }

  private buildState(): OfficialAgentConfigState {
    return OfficialAgentConfigStateSchema.parse({
      hasSiteApiKey: this.runtime.hasSiteApiKey,
      ...(this.disk.keyName ? { keyName: this.disk.keyName } : {}),
      ...(this.disk.tenantId ? { tenantId: this.disk.tenantId } : {}),
      modelQuota: this.disk.modelQuota,
      wallet: this.disk.wallet,
      transferPolicy: this.disk.transferPolicy,
      hosts: this.disk.hosts,
      selectedHostId: this.disk.selectedHostId,
      ...(this.runtime.selectedHostUnavailableReason
        ? {
            selectedHostUnavailableReason:
              this.runtime.selectedHostUnavailableReason
          }
        : {}),
      workHostBindings: this.disk.workHostBindings,
      models: this.deriveSelectedHostModels(),
      disabledModelIds: this.disk.disabledModelIds,
      ...(this.disk.overviewFetchedAt
        ? { overviewFetchedAt: this.disk.overviewFetchedAt }
        : {}),
      connectionStatus: this.runtime.connectionStatus,
      ...(this.runtime.latencyMs !== undefined
        ? { latencyMs: Math.max(0, Math.round(this.runtime.latencyMs)) }
        : {}),
      ...(this.runtime.lastError
        ? {
            lastError: this.runtime.lastError,
            lastErrorCode: this.runtime.lastErrorCode
          }
        : {})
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

  private enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const result = this.writeChain.then(task, task);
    this.writeChain = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  private async persistDisk(
    nextDisk: OfficialAgentDiskRecordV2
  ): Promise<void> {
    await writeJsonAtomic(this.filePath, nextDisk, { mode: 0o600 });
    this.disk = nextDisk;
    this.migratedFromLegacy = false;
  }

  getStateSync(): OfficialAgentConfigState {
    this.ensureLoadedSync();
    return this.buildState();
  }

  setHasSiteApiKeySync(hasSiteApiKey: boolean): OfficialAgentConfigState {
    this.ensureLoadedSync();
    if (this.runtime.hasSiteApiKey !== hasSiteApiKey) {
      this.runtime.hasSiteApiKey = hasSiteApiKey;
      return this.emitChange();
    }
    return this.buildState();
  }

  async getState(): Promise<OfficialAgentConfigState> {
    await this.writeChain;
    this.ensureLoadedSync();
    if (this.migratedFromLegacy) {
      return this.enqueueWrite(async () => {
        if (this.migratedFromLegacy) {
          await this.persistDisk(this.disk);
        }
        return this.buildState();
      });
    }
    return this.buildState();
  }

  async applyOverview(
    overview: OfficialAgentOverview,
    options: { latencyMs?: number; assertCurrent?: () => void } = {}
  ): Promise<{
    state: OfficialAgentConfigState;
    shouldPersistPreferredHost: boolean;
  }> {
    return this.enqueueWrite(async () => {
      this.ensureLoadedSync();
      options.assertCurrent?.();
      const tenantChanged =
        !!this.disk.tenantId && this.disk.tenantId !== overview.tenantId;
      const resolved = resolveOfficialAgentHostSelection(
        tenantChanged ? null : this.disk.selectedHostId,
        overview.agentWallet.lastSelectedHostId,
        overview.hosts
      );
      const nextDisk: OfficialAgentDiskRecordV2 = {
        ...this.disk,
        version: 2,
        selectedHostId: resolved.selectedHostId,
        workHostBindings: tenantChanged ? {} : this.disk.workHostBindings,
        tenantId: overview.tenantId,
        keyName: overview.keyName || undefined,
        modelQuota: overview.modelQuota,
        wallet: overview.agentWallet,
        transferPolicy: overview.transferPolicy,
        hosts: overview.hosts,
        overviewFetchedAt: overview.queriedAt
      };
      await this.persistDisk(nextDisk);
      this.runtime = {
        hasSiteApiKey: true,
        selectedHostUnavailableReason: resolved.unavailableReason,
        connectionStatus:
          resolved.selectedHostId && !resolved.unavailableReason
            ? "connected"
            : "disconnected",
        latencyMs: options.latencyMs,
        lastError: undefined
      };
      return {
        state: this.emitChange(),
        shouldPersistPreferredHost: resolved.shouldPersistPreferredHost
      };
    });
  }

  async selectHost(hostId: string): Promise<OfficialAgentConfigState> {
    const trimmed = hostId.trim();
    if (!trimmed) {
      throw new OfficialAgentConfigError(
        "no_host_selected",
        "请选择有效的云端智能体节点。"
      );
    }
    return this.enqueueWrite(async () => {
      this.ensureLoadedSync();
      const host = this.disk.hosts.find((item) => item.id === trimmed);
      const unavailableReason = host
        ? unavailableReasonForHost(host)
        : undefined;
      const nextWallet = this.disk.wallet
        ? { ...this.disk.wallet, lastSelectedHostId: trimmed }
        : null;
      const nextDisk: OfficialAgentDiskRecordV2 = {
        ...this.disk,
        version: 2,
        selectedHostId: trimmed,
        wallet: nextWallet
      };
      await this.persistDisk(nextDisk);
      this.runtime.selectedHostUnavailableReason = unavailableReason;
      this.runtime.connectionStatus =
        host && host.selectable ? "connected" : "disconnected";
      this.runtime.lastError = undefined;
      this.runtime.lastErrorCode = undefined;
      return this.emitChange();
    });
  }

  async recordWorkHostBinding(
    workId: string,
    hostId: string,
    assertCurrent?: () => void,
    siteModel?: OfficialAgentWorkHostBinding["siteModel"]
  ): Promise<OfficialAgentConfigState> {
    const trimmedWork = workId.trim();
    const trimmedHost = hostId.trim();
    if (!trimmedWork || !trimmedHost) {
      return this.getState();
    }
    return this.enqueueWrite(async () => {
      this.ensureLoadedSync();
      assertCurrent?.();
      const existing = this.disk.workHostBindings[trimmedWork];
      if (
        existing?.hostId === trimmedHost &&
        existing.siteModel?.publicModelId === siteModel?.publicModelId &&
        existing.siteModel?.dwSessionId === siteModel?.dwSessionId
      ) {
        return this.buildState();
      }
      const nextDisk: OfficialAgentDiskRecordV2 = {
        ...this.disk,
        version: 2,
        workHostBindings: {
          ...this.disk.workHostBindings,
          [trimmedWork]: {
            hostId: trimmedHost,
            ...(siteModel ? { siteModel } : {}),
            boundAt: nowIso()
          }
        }
      };
      await this.persistDisk(nextDisk);
      return this.emitChange();
    });
  }

  async applyTransferBalances(
    modelQuota: OfficialAgentModelQuotaSummary,
    wallet: OfficialAgentWallet
  ): Promise<OfficialAgentConfigState> {
    return this.enqueueWrite(async () => {
      this.ensureLoadedSync();
      const nextDisk: OfficialAgentDiskRecordV2 = {
        ...this.disk,
        version: 2,
        modelQuota,
        wallet
      };
      await this.persistDisk(nextDisk);
      this.runtime.lastError = undefined;
      this.runtime.lastErrorCode = undefined;
      return this.emitChange();
    });
  }

  async clearSiteAccountState(): Promise<OfficialAgentConfigState> {
    return this.enqueueWrite(async () => {
      this.ensureLoadedSync();
      const nextDisk: OfficialAgentDiskRecordV2 = {
        version: 2,
        selectedHostId: null,
        workHostBindings: {},
        disabledModelIds: this.disk.disabledModelIds,
        modelQuota: null,
        wallet: null,
        transferPolicy: null,
        hosts: []
      };
      await this.persistDisk(nextDisk);
      this.runtime = {
        hasSiteApiKey: false,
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
      const nextDisk: OfficialAgentDiskRecordV2 = {
        ...this.disk,
        version: 2,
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
      let diskDirty = this.migratedFromLegacy;
      const nextDisk: OfficialAgentDiskRecordV2 = {
        ...this.disk,
        version: 2
      };

      if (patch.selectedHostId !== undefined) {
        nextDisk.selectedHostId = patch.selectedHostId;
        diskDirty = true;
      }
      if (patch.disabledModelIds !== undefined) {
        nextDisk.disabledModelIds = dedupeStrings(patch.disabledModelIds);
        diskDirty = true;
      }
      if (patch.workHostBindings !== undefined) {
        nextDisk.workHostBindings = parseWorkHostBindings(
          patch.workHostBindings
        );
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
      if ("modelQuota" in patch) {
        nextDisk.modelQuota = patch.modelQuota
          ? OfficialAgentModelQuotaSummarySchema.parse(patch.modelQuota)
          : null;
        diskDirty = true;
      }
      if ("wallet" in patch) {
        nextDisk.wallet = patch.wallet
          ? OfficialAgentWalletSchema.parse(patch.wallet)
          : null;
        diskDirty = true;
      }
      if ("transferPolicy" in patch) {
        nextDisk.transferPolicy = patch.transferPolicy
          ? OfficialAgentTransferPolicySchema.parse(patch.transferPolicy)
          : null;
        diskDirty = true;
      }
      if (patch.hosts !== undefined) {
        nextDisk.hosts = patch.hosts.map((host) =>
          OfficialAgentHostSchema.parse(host)
        );
        diskDirty = true;
      }
      if ("overviewFetchedAt" in patch) {
        if (patch.overviewFetchedAt) {
          nextDisk.overviewFetchedAt = patch.overviewFetchedAt;
        } else {
          delete nextDisk.overviewFetchedAt;
        }
        diskDirty = true;
      }

      if (diskDirty) {
        await this.persistDisk(nextDisk);
      }

      if ("selectedHostUnavailableReason" in patch) {
        this.runtime.selectedHostUnavailableReason =
          patch.selectedHostUnavailableReason;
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
        this.runtime.lastErrorCode = patch.lastError
          ? patch.lastErrorCode
          : undefined;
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
