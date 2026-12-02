import {
  AntigravityMappingChangesSchema,
  AntigravityWorkInputSchema,
  CommandEnvelopeSchema,
  OfficialAgentCoreWritebackResultSchema,
  OfficialAgentMappingBundleSchema,
  OfficialAgentModelSchema,
  OfficialAgentPingResultSchema,
  OfficialAgentQuotaSchema,
  OfficialAgentSyncWorkResultSchema,
  SystemEventEnvelopeSchema,
  createEnvelope,
  scriptScreenplayFormatRequirements,
  type CommandEnvelope,
  type CommandResult,
  type LongAgentId,
  type LongAgentProfile,
  type OfficialAgentConfigState,
  type OfficialAgentMappingBundle,
  type OfficialAgentModel,
  type OfficialAgentQuota,
  type OfficialAgentSyncWorkResult,
  type PromptLocale,
  type ScriptWorkspaceAgentProfile,
  type SessionPromptCommandPayload,
  type ShortWorkspaceAgentProfile,
  type SystemEventEnvelope
} from "@deepwrite/contracts";
import { createId, isRecord, nowIso } from "@deepwrite/shared";
import {
  activeRunResourceIds,
  hasActiveResourceRun
} from "../active-resource-runs";
import {
  buildExternalAgentMappingPayload,
  type AntigravityUtilityRequest,
  type ExternalAgentMappingPayload
} from "../antigravity";
import type { AgentTeamConfigStore } from "../agent-team-config-store";
import type { GeneralSettingsStore } from "../general-settings-store";
import type { LongAgentConfigStore } from "../long-agent-config-store";
import { nativeLocale } from "../native-i18n";
import {
  OfficialAgentConfigError,
  normalizeOfficialAgentGatewayUrl,
  officialAgentWsUrl,
  type OfficialAgentStore
} from "../official-agent-store";
import type { WorkspaceAgentConfigStore } from "../workspace-agent-config-store";
import type { ActiveRun } from "./command-types";
import { rejectedResult } from "./errors";

const GATEWAY_HTTP_TIMEOUT_MS = 15_000;

interface GatewayQuotaResponse {
  tenantId: string;
  name?: string;
  maxConcurrentRuns?: number;
  quota: OfficialAgentQuota;
}

type OfficialAgentSyncWorkPayload = Extract<
  CommandEnvelope,
  { type: "officialAgent.syncWork" }
>["payload"];

export type OfficialAgentSyncTarget = LongAgentId | "short" | "script";

export interface OfficialAgentActiveWork {
  workId: string;
  target: OfficialAgentSyncTarget;
}

export interface OfficialAgentDebouncedSync {
  remember(workId: string, target: OfficialAgentSyncTarget): void;
  getActive(): OfficialAgentActiveWork | undefined;
  schedule(override?: OfficialAgentActiveWork): void;
  cancel(): void;
}

export type OfficialAgentFetcher = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

export interface OfficialAgentCommandContext {
  store: OfficialAgentStore;
  request: AntigravityUtilityRequest;
  broadcastEvent: (event: SystemEventEnvelope) => void;
  activeRuns: Map<string, ActiveRun>;
  requireWorkspaceAgentConfigStore: () => WorkspaceAgentConfigStore;
  requireLongAgentConfigStore: () => LongAgentConfigStore;
  debouncedSync?: OfficialAgentDebouncedSync;
  fetch?: OfficialAgentFetcher;
  mainFrame?: boolean;
  warn?: (message: string, error?: unknown) => void;
}

export interface OfficialAgentBundleContext {
  supervisor: {
    requestCommand: AntigravityUtilityRequest;
  };
  requireAgentTeamConfigStore: () => AgentTeamConfigStore;
  requireGeneralSettingsStore?: () => GeneralSettingsStore;
  onOfficialAgentWorkPrepared?: (work: OfficialAgentActiveWork) => void;
}

function officialAgentInternalCommand(
  type: string,
  payload: object
): CommandEnvelope {
  return CommandEnvelopeSchema.parse(
    createEnvelope(type, payload, { id: createId("official_agent") })
  );
}

export function rejectedOfficialAgentCommand(
  id: string,
  error: unknown
): CommandResult {
  if (error instanceof OfficialAgentConfigError) {
    const code = error.code.startsWith("officialAgent.")
      ? error.code
      : `officialAgent.${error.code}`;
    return rejectedResult(id, code, error.message);
  }
  return rejectedResult(
    id,
    "officialAgent.operation_failed",
    error instanceof Error && error.message
      ? error.message
      : "官方智能体操作失败，请重试。"
  );
}

function defaultFetch(): OfficialAgentFetcher {
  return (input, init) => globalThis.fetch(input, init);
}

async function fetchGatewayJson<T>(
  fetcher: OfficialAgentFetcher,
  url: string,
  init: RequestInit,
  parse: (raw: unknown) => T | undefined,
  options: { auth?: boolean } = {}
): Promise<{ data: T; latencyMs: number }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), GATEWAY_HTTP_TIMEOUT_MS);
  timeout.unref?.();
  const startedAt = Date.now();
  let response: Response;
  try {
    response = await fetcher(url, {
      ...init,
      signal: controller.signal
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    throw new OfficialAgentConfigError(
      "gateway_unreachable",
      timedOut
        ? "连接官方智能体网关超时，请检查网络或网关地址后重试。"
        : "无法连接到官方智能体网关，请检查网络或网关地址。"
    );
  } finally {
    clearTimeout(timeout);
  }
  const latencyMs = Math.max(0, Date.now() - startedAt);
  if (response.status === 401 || response.status === 403) {
    throw new OfficialAgentConfigError(
      "gateway_auth_failed",
      options.auth
        ? "官方智能体 API Key 无效或已失效，请检查后重试。"
        : "官方智能体网关拒绝访问，请检查鉴权配置。"
    );
  }
  if (!response.ok) {
    throw new OfficialAgentConfigError(
      "gateway_request_failed",
      `官方智能体网关返回异常状态（HTTP ${response.status}）。`
    );
  }
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new OfficialAgentConfigError(
      "gateway_request_failed",
      "官方智能体网关返回的数据格式无效。"
    );
  }
  const parsed = parse(raw);
  if (parsed === undefined) {
    throw new OfficialAgentConfigError(
      "gateway_request_failed",
      "官方智能体网关返回的数据结构不符合预期。"
    );
  }
  return { data: parsed, latencyMs };
}

async function fetchGatewayHealth(
  fetcher: OfficialAgentFetcher,
  gatewayUrl: string
): Promise<number> {
  const { latencyMs } = await fetchGatewayJson(
    fetcher,
    `${gatewayUrl}/health`,
    { method: "GET" },
    (raw) =>
      isRecord(raw) && typeof raw.status === "string" && raw.status.length > 0
        ? { status: raw.status }
        : undefined
  );
  return latencyMs;
}

async function fetchGatewayModels(
  fetcher: OfficialAgentFetcher,
  gatewayUrl: string
): Promise<{ models: OfficialAgentModel[]; latencyMs: number }> {
  const { data, latencyMs } = await fetchGatewayJson(
    fetcher,
    `${gatewayUrl}/v1/public/models`,
    { method: "GET" },
    (raw) => {
      if (!isRecord(raw) || !Array.isArray(raw.models)) return undefined;
      const models: OfficialAgentModel[] = [];
      for (const item of raw.models) {
        const parsed = OfficialAgentModelSchema.safeParse(item);
        if (!parsed.success) return undefined;
        models.push(parsed.data);
      }
      return { models };
    }
  );
  return { models: data.models, latencyMs };
}

async function fetchGatewayQuota(
  fetcher: OfficialAgentFetcher,
  gatewayUrl: string,
  apiKey: string
): Promise<{ quotaInfo: GatewayQuotaResponse; latencyMs: number }> {
  const { data, latencyMs } = await fetchGatewayJson(
    fetcher,
    `${gatewayUrl}/v1/me/quota`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`
      }
    },
    (raw) => {
      if (
        !isRecord(raw) ||
        typeof raw.tenantId !== "string" ||
        !raw.tenantId.trim()
      ) {
        return undefined;
      }
      const quota = OfficialAgentQuotaSchema.safeParse(raw.quota);
      if (!quota.success) return undefined;
      const name = typeof raw.name === "string" ? raw.name : undefined;
      const maxConcurrentRuns =
        typeof raw.maxConcurrentRuns === "number" &&
        Number.isInteger(raw.maxConcurrentRuns) &&
        raw.maxConcurrentRuns > 0
          ? raw.maxConcurrentRuns
          : undefined;
      return {
        tenantId: raw.tenantId,
        ...(name !== undefined ? { name } : {}),
        ...(maxConcurrentRuns !== undefined ? { maxConcurrentRuns } : {}),
        quota: quota.data
      };
    },
    { auth: true }
  );
  return { quotaInfo: data, latencyMs };
}

async function disconnectOfficialAgent(
  request: AntigravityUtilityRequest,
  warn?: (message: string, error?: unknown) => void
): Promise<void> {
  try {
    await request(
      "agent",
      officialAgentInternalCommand("agent.official_agent_disconnect", {}),
      10_000
    );
  } catch (error) {
    warn?.("DeepWrite failed to disconnect official agent session:", error);
  }
}

export async function fetchOfficialAgentMappingBundle(
  request: AntigravityUtilityRequest,
  mappingPayload: ExternalAgentMappingPayload
): Promise<OfficialAgentMappingBundle> {
  const corePayload = {
    ...mappingPayload,
    members: mappingPayload.members.map(
      ({ id, name, description, prompt, mcp }) => ({
        id,
        name,
        description,
        prompt,
        mcp
      })
    )
  };
  const result = await request(
    "core",
    officialAgentInternalCommand(
      "core.official_agent_mapping_sources",
      corePayload
    ),
    60_000
  );
  if (result.status !== "accepted") {
    throw new OfficialAgentConfigError(
      "operation_failed",
      result.error.message || "构建官方智能体作品映射失败。"
    );
  }
  return OfficialAgentMappingBundleSchema.parse(result.payload);
}

async function resolveOfficialAgentTeamMembers(
  ctx: OfficialAgentBundleContext,
  workspaceType: "long" | "short" | "script",
  parentAgentId: LongAgentId | "short" | "script",
  bookId: string
) {
  const members = await ctx
    .requireAgentTeamConfigStore()
    .resolve(workspaceType, parentAgentId, bookId);
  const dwPresetEnabled =
    (await ctx.requireGeneralSettingsStore?.().list())?.settings
      .experimentalDwPreset === true;
  return dwPresetEnabled
    ? members
    : members.filter((member) => !member.dwPreset);
}

export async function prepareOfficialAgentMappingBundle(
  ctx: OfficialAgentBundleContext,
  payload: SessionPromptCommandPayload,
  locale: PromptLocale,
  shortProfile:
    ShortWorkspaceAgentProfile | ScriptWorkspaceAgentProfile | undefined,
  longProfile: LongAgentProfile | undefined
): Promise<OfficialAgentMappingBundle> {
  const request = ctx.supervisor.requestCommand.bind(ctx.supervisor);
  const team = payload.agentTeamMode === "team";
  const { longWorkspace, shortWorkspace, scriptWorkspace } =
    payload.workspaceContext ?? {};
  let mappingPayload: ExternalAgentMappingPayload;
  let activeWork: OfficialAgentActiveWork;

  if (longWorkspace && longProfile) {
    const { bookId } = longWorkspace;
    const members = team
      ? await resolveOfficialAgentTeamMembers(
          ctx,
          "long",
          longProfile.id,
          bookId
        )
      : undefined;
    mappingPayload = buildExternalAgentMappingPayload(
      { workId: bookId, workType: "long" },
      longProfile.systemPrompt,
      locale,
      members
    );
    activeWork = { workId: bookId, target: longProfile.id };
  } else if (shortWorkspace && shortProfile?.id === "short") {
    const { workId } = AntigravityWorkInputSchema.parse({
      workId: shortWorkspace.id
    });
    const members = team
      ? await resolveOfficialAgentTeamMembers(
          ctx,
          "short",
          shortProfile.id,
          workId
        )
      : undefined;
    mappingPayload = buildExternalAgentMappingPayload(
      { workId, workType: "short" },
      shortProfile.systemPrompt,
      locale,
      members
    );
    activeWork = { workId, target: "short" };
  } else if (scriptWorkspace && shortProfile?.id === "script") {
    const { workId } = AntigravityWorkInputSchema.parse({
      workId: scriptWorkspace.id
    });
    const members = team
      ? await resolveOfficialAgentTeamMembers(
          ctx,
          "script",
          shortProfile.id,
          workId
        )
      : undefined;
    const mainPrompt = `${shortProfile.systemPrompt}\n\n${scriptScreenplayFormatRequirements(locale).trim()}`;
    mappingPayload = buildExternalAgentMappingPayload(
      { workId, workType: "script" },
      mainPrompt,
      locale,
      members
    );
    activeWork = { workId, target: "script" };
  } else {
    throw new OfficialAgentConfigError(
      "work_required",
      "官方智能体需要在短篇、剧本或长篇作品空间中使用。"
    );
  }

  const bundle = await fetchOfficialAgentMappingBundle(request, mappingPayload);
  ctx.onOfficialAgentWorkPrepared?.(activeWork);
  return bundle;
}

export async function syncOfficialAgentWork(
  ctx: Pick<
    OfficialAgentCommandContext,
    | "store"
    | "request"
    | "requireWorkspaceAgentConfigStore"
    | "requireLongAgentConfigStore"
    | "debouncedSync"
  >,
  input: OfficialAgentSyncWorkPayload
): Promise<OfficialAgentSyncWorkResult> {
  const apiKey = await ctx.store.resolveApiKey();
  if (!apiKey) {
    const current = await ctx.store.getState();
    throw new OfficialAgentConfigError(
      "missing_api_key",
      current.lastError || "请先在设置中配置官方智能体 API Key。"
    );
  }

  const locale = nativeLocale();
  let mappingPayload: ExternalAgentMappingPayload;
  let activeTarget: OfficialAgentSyncTarget;

  if ("longAgentId" in input && input.longAgentId) {
    const profile = await ctx
      .requireLongAgentConfigStore()
      .resolve(input.longAgentId);
    mappingPayload = buildExternalAgentMappingPayload(
      { workId: input.workId, workType: "long" },
      profile.systemPrompt,
      locale
    );
    activeTarget = input.longAgentId;
  } else {
    const workType = input.workType ?? "short";
    const { workId } = AntigravityWorkInputSchema.parse({
      workId: input.workId
    });
    const profile =
      workType === "script"
        ? await ctx
            .requireWorkspaceAgentConfigStore()
            .resolve("script", "script")
        : await ctx
            .requireWorkspaceAgentConfigStore()
            .resolve("short", "short");
    const mainPrompt =
      workType === "script"
        ? `${profile.systemPrompt}\n\n${scriptScreenplayFormatRequirements(locale).trim()}`
        : profile.systemPrompt;
    mappingPayload = buildExternalAgentMappingPayload(
      { workId, workType },
      mainPrompt,
      locale
    );
    activeTarget = workType;
  }

  const bundle = await fetchOfficialAgentMappingBundle(
    ctx.request,
    mappingPayload
  );
  const state = await ctx.store.getState();
  const wsUrl = officialAgentWsUrl(state.gatewayUrl);
  const syncResult = await ctx.request(
    "agent",
    officialAgentInternalCommand("agent.official_agent_sync", {
      wsUrl,
      apiKey,
      workId: bundle.workId,
      treeHash: bundle.treeHash,
      sources: bundle.sources
    }),
    60_000
  );
  if (syncResult.status !== "accepted") {
    throw new OfficialAgentConfigError(
      "operation_failed",
      syncResult.error.message || "同步作品到官方智能体云端失败。"
    );
  }
  const parsed = OfficialAgentSyncWorkResultSchema.parse(syncResult.payload);
  ctx.debouncedSync?.remember(bundle.workId, activeTarget);
  return parsed;
}

export function createOfficialAgentDebouncedSync(
  syncFn: (work: OfficialAgentActiveWork) => Promise<unknown> | void,
  delayMs = 1500,
  warn: (message: string, error?: unknown) => void = (message, error) =>
    console.warn(message, error)
): OfficialAgentDebouncedSync {
  let active: OfficialAgentActiveWork | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  return {
    remember(workId, target) {
      active = { workId, target };
    },
    getActive() {
      return active;
    },
    schedule(override) {
      const target = override ?? active;
      if (!target) return;
      if (timer) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        timer = undefined;
        void Promise.resolve()
          .then(() => syncFn(target))
          .catch((error: unknown) => {
            warn("DeepWrite official agent debounced pre-sync failed:", error);
          });
      }, delayMs);
      timer.unref?.();
    },
    cancel() {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
    }
  };
}

function buildQuotaSnapshotPatch(
  quotaInfo: GatewayQuotaResponse,
  queriedAt: string
): {
  quota: OfficialAgentQuota;
  quotaQueriedAt: string;
  keyName?: string | undefined;
  tenantId: string;
  maxConcurrentRuns?: number | undefined;
} {
  return {
    quota: quotaInfo.quota,
    quotaQueriedAt: queriedAt,
    tenantId: quotaInfo.tenantId,
    keyName: quotaInfo.name || undefined,
    maxConcurrentRuns: quotaInfo.maxConcurrentRuns
  };
}

export async function handleOfficialAgentCommands(
  ctx: OfficialAgentCommandContext,
  command: CommandEnvelope
): Promise<CommandResult | undefined> {
  if (!command.type.startsWith("officialAgent.")) {
    return undefined;
  }
  if (ctx.mainFrame === false) {
    return rejectedResult(
      command.id,
      "officialAgent.untrusted_frame",
      "官方智能体操作仅允许从应用主界面发起。"
    );
  }
  const accepted = (payload: unknown): CommandResult => ({
    status: "accepted",
    requestId: command.id,
    payload
  });
  const fetcher = ctx.fetch ?? defaultFetch();

  try {
    switch (command.type) {
      case "officialAgent.getState":
        return accepted(await ctx.store.getState());

      case "officialAgent.saveConfig": {
        const { gatewayUrl: rawGatewayUrl, apiKey: rawApiKey } =
          command.payload;
        const current = await ctx.store.getState();
        const nextGatewayUrl = rawGatewayUrl
          ? normalizeOfficialAgentGatewayUrl(rawGatewayUrl)
          : current.gatewayUrl;
        const nextApiKeyInput = rawApiKey?.trim();
        if (nextApiKeyInput && !ctx.store.isEncryptionAvailable()) {
          throw new OfficialAgentConfigError(
            "encryption_unavailable",
            "当前系统安全存储不可用，DeepWrite 不会把官方智能体 API Key 以明文写入磁盘。"
          );
        }
        const existingApiKey = await ctx.store.resolveApiKey();
        const effectiveApiKey = nextApiKeyInput || existingApiKey;

        if (!rawGatewayUrl && !nextApiKeyInput) {
          return accepted(current);
        }

        let state: OfficialAgentConfigState;
        if (effectiveApiKey) {
          const { quotaInfo, latencyMs } = await fetchGatewayQuota(
            fetcher,
            nextGatewayUrl,
            effectiveApiKey
          );
          const { models } = await fetchGatewayModels(fetcher, nextGatewayUrl);

          if (rawGatewayUrl) {
            await ctx.store.saveGatewayUrl(nextGatewayUrl);
          }
          if (nextApiKeyInput) {
            await ctx.store.saveApiKey(nextApiKeyInput);
          }
          await disconnectOfficialAgent(ctx.request, ctx.warn);
          const now = nowIso();
          state = await ctx.store.updateSnapshot({
            models,
            modelsFetchedAt: now,
            ...buildQuotaSnapshotPatch(quotaInfo, now),
            connectionStatus: "connected",
            latencyMs,
            lastError: undefined
          });
        } else {
          const { models, latencyMs } = await fetchGatewayModels(
            fetcher,
            nextGatewayUrl
          );
          if (rawGatewayUrl) {
            await ctx.store.saveGatewayUrl(nextGatewayUrl);
          }
          await disconnectOfficialAgent(ctx.request, ctx.warn);
          state = await ctx.store.updateSnapshot({
            models,
            modelsFetchedAt: nowIso(),
            quota: null,
            quotaQueriedAt: undefined,
            keyName: undefined,
            tenantId: undefined,
            maxConcurrentRuns: undefined,
            connectionStatus: "disconnected",
            latencyMs,
            lastError: undefined
          });
        }
        return accepted(state);
      }

      case "officialAgent.clearApiKey": {
        const state = await ctx.store.clearApiKey();
        await disconnectOfficialAgent(ctx.request, ctx.warn);
        return accepted(state);
      }

      case "officialAgent.refresh": {
        const current = await ctx.store.getState();
        const apiKey = await ctx.store.resolveApiKey();
        try {
          const { models, latencyMs: modelsLatencyMs } =
            await fetchGatewayModels(fetcher, current.gatewayUrl);
          const now = nowIso();
          if (apiKey) {
            const { quotaInfo, latencyMs: quotaLatencyMs } =
              await fetchGatewayQuota(fetcher, current.gatewayUrl, apiKey);
            const state = await ctx.store.updateSnapshot({
              models,
              modelsFetchedAt: now,
              ...buildQuotaSnapshotPatch(quotaInfo, now),
              connectionStatus: "connected",
              latencyMs: quotaLatencyMs,
              lastError: undefined
            });
            return accepted(state);
          }
          const state = await ctx.store.updateSnapshot({
            models,
            modelsFetchedAt: now,
            connectionStatus: "disconnected",
            latencyMs: modelsLatencyMs,
            lastError: undefined
          });
          return accepted(state);
        } catch (error) {
          await ctx.store.updateSnapshot({
            connectionStatus: "error",
            latencyMs: undefined,
            lastError:
              error instanceof Error && error.message
                ? error.message
                : "刷新官方智能体信息失败。"
          });
          throw error;
        }
      }

      case "officialAgent.testConnection": {
        const current = await ctx.store.getState();
        const apiKey = await ctx.store.resolveApiKey();
        await ctx.store.updateSnapshot({
          connectionStatus: "connecting",
          lastError: undefined
        });
        if (apiKey) {
          const wsUrl = officialAgentWsUrl(current.gatewayUrl);
          try {
            const pingCommandResult = await ctx.request(
              "agent",
              officialAgentInternalCommand("agent.official_agent_ping", {
                wsUrl,
                apiKey
              }),
              15_000
            );
            if (pingCommandResult.status !== "accepted") {
              const state = await ctx.store.updateSnapshot({
                connectionStatus: "error",
                latencyMs: undefined,
                lastError:
                  pingCommandResult.error.message || "官方智能体连接测试失败。"
              });
              return accepted(state);
            }
            const ping = OfficialAgentPingResultSchema.parse(
              pingCommandResult.payload
            );
            if (!ping.ok) {
              const state = await ctx.store.updateSnapshot({
                connectionStatus: "error",
                latencyMs: ping.latencyMs,
                lastError: "官方智能体连接测试未通过。"
              });
              return accepted(state);
            }
            const now = nowIso();
            const state = await ctx.store.updateSnapshot({
              connectionStatus: "connected",
              latencyMs: ping.latencyMs,
              lastError: undefined,
              ...(ping.tenantId ? { tenantId: ping.tenantId } : {}),
              ...(ping.keyName ? { keyName: ping.keyName } : {}),
              ...(ping.maxConcurrentRuns
                ? { maxConcurrentRuns: ping.maxConcurrentRuns }
                : {}),
              ...(ping.quota ? { quota: ping.quota, quotaQueriedAt: now } : {}),
              ...(ping.models
                ? { models: ping.models, modelsFetchedAt: now }
                : {})
            });
            return accepted(state);
          } catch (error) {
            const state = await ctx.store.updateSnapshot({
              connectionStatus: "error",
              latencyMs: undefined,
              lastError:
                error instanceof Error && error.message
                  ? error.message
                  : "官方智能体连接测试失败。"
            });
            return accepted(state);
          }
        }

        try {
          const latencyMs = await fetchGatewayHealth(
            fetcher,
            current.gatewayUrl
          );
          const { models } = await fetchGatewayModels(
            fetcher,
            current.gatewayUrl
          );
          const state = await ctx.store.updateSnapshot({
            models,
            modelsFetchedAt: nowIso(),
            connectionStatus: "disconnected",
            latencyMs,
            lastError: undefined
          });
          return accepted(state);
        } catch (error) {
          const state = await ctx.store.updateSnapshot({
            connectionStatus: "error",
            latencyMs: undefined,
            lastError:
              error instanceof Error && error.message
                ? error.message
                : "无法连接到官方智能体网关。"
          });
          return accepted(state);
        }
      }

      case "officialAgent.setModelEnabled": {
        const state = await ctx.store.setModelEnabled(
          command.payload.modelId,
          command.payload.enabled
        );
        return accepted(state);
      }

      case "officialAgent.syncWork": {
        const result = await syncOfficialAgentWork(ctx, command.payload);
        return accepted(result);
      }

      case "officialAgent.mappingChanges": {
        const result = await ctx.request(
          "core",
          officialAgentInternalCommand("core.official_agent_mapping_changes", {
            workId: command.payload.workId
          }),
          60_000
        );
        if (result.status !== "accepted") {
          return { ...result, requestId: command.id };
        }
        return accepted(AntigravityMappingChangesSchema.parse(result.payload));
      }

      case "officialAgent.applyMappingWriteback": {
        if (
          hasActiveResourceRun(
            ctx.activeRuns.size,
            activeRunResourceIds(ctx.activeRuns.values()),
            [command.payload.workId]
          )
        ) {
          return rejectedResult(
            command.id,
            "officialAgent.work_busy",
            "请等待作品的智能体运行结束后再回写。"
          );
        }
        const coreResult = await ctx.request(
          "core",
          officialAgentInternalCommand(
            "core.official_agent_apply_writeback",
            command.payload
          ),
          60_000
        );
        if (coreResult.status !== "accepted") {
          return { ...coreResult, requestId: command.id };
        }
        const parsed = OfficialAgentCoreWritebackResultSchema.parse(
          coreResult.payload
        );
        if (parsed.ackEntries.length > 0 || parsed.discardPaths.length > 0) {
          const apiKey = await ctx.store.resolveApiKey();
          if (apiKey) {
            const state = await ctx.store.getState();
            const wsUrl = officialAgentWsUrl(state.gatewayUrl);
            try {
              const ackResult = await ctx.request(
                "agent",
                officialAgentInternalCommand(
                  "agent.official_agent_writeback_ack",
                  {
                    wsUrl,
                    apiKey,
                    workId: command.payload.workId,
                    ackEntries: parsed.ackEntries,
                    discardPaths: parsed.discardPaths
                  }
                ),
                30_000
              );
              if (ackResult.status !== "accepted") {
                ctx.warn?.(
                  "DeepWrite failed to acknowledge official agent writeback in cloud:",
                  ackResult.error
                );
              }
            } catch (error) {
              ctx.warn?.(
                "DeepWrite failed to acknowledge official agent writeback in cloud:",
                error
              );
            }
          }
        }
        const libraries = new Set(
          parsed.results.flatMap(({ status, libraryId }) =>
            status === "applied" && libraryId ? [libraryId] : []
          )
        );
        for (const resourceId of libraries) {
          ctx.broadcastEvent(
            SystemEventEnvelopeSchema.parse(
              createEnvelope(
                "externalControl.resource_changed",
                { domain: "library", resourceId },
                { id: createId("evt_official_agent_writeback") }
              )
            )
          );
        }
        return accepted(parsed.results);
      }

      default:
        return undefined;
    }
  } catch (error) {
    return rejectedOfficialAgentCommand(command.id, error);
  }
}
