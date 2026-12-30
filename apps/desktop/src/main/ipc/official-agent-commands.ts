import {
  resolveExternalAgentTeam,
  type ExternalAgentTeamContext
} from "./external-agent-team";
import {
  AntigravityMappingChangesSchema,
  AntigravityWorkInputSchema,
  CommandEnvelopeSchema,
  MysteryBookIdSchema,
  OfficialAgentCoreWritebackResultSchema,
  OfficialAgentMappingBundleSchema,
  OfficialAgentPingResultSchema,
  OfficialAgentConnectionErrorCodeSchema,
  OFFICIAL_AGENT_HANDSHAKE_BUDGET_MS,
  OFFICIAL_AGENT_TEST_TIMEOUT_MS,
  OfficialAgentSyncWorkResultSchema,
  SiteModelRouteSchema,
  SystemEventEnvelopeSchema,
  createEnvelope,
  type AcademicAgentProfile,
  type CommandEnvelope,
  type CommandResult,
  type LongAgentId,
  type LongAgentProfile,
  type MysteryAgentProfile,
  type NonLongExternalAgentWorkType,
  type OfficialAgentConfigState,
  type OfficialAgentCredentialScope,
  type OfficialAgentMappingBundle,
  type OfficialAgentSessionToken,
  type SiteModelSessionInput,
  type SiteModelSessionToken,
  type OfficialAgentSyncWorkResult,
  type PresetManagementRuntimeContext,
  type PromptLocale,
  type ScriptWorkspaceAgentProfile,
  type SessionPromptCommandPayload,
  type ShortWorkspaceAgentProfile,
  type SystemEventEnvelope,
  type WeMediaAgentProfile
} from "@deepwrite/contracts";
import { createId } from "@deepwrite/shared";
import {
  activeRunResourceIds,
  hasActiveResourceRun
} from "../active-resource-runs";
import {
  appendExternalWorkHardConstraints,
  buildExternalAgentMappingPayload,
  resolveExternalWorkHardConstraints,
  type AntigravityUtilityRequest,
  type ExternalAgentMappingPayload
} from "../antigravity";
import {
  OfficialAgentSessionTokenCache,
  deleteSiteAgentHostProject,
  fetchSiteAgentOverview,
  issueSiteModelSession,
  listSiteAgentHostProjects,
  listSiteAgentTransfers,
  setSiteAgentPreferredHost,
  transferSiteAgentQuota,
  type SiteAgentFetcher
} from "../deepwrite-site-agent-api";
import type { AcademicAgentConfigStore } from "../academic-agent-config-store";
import type { LongAgentConfigStore } from "../long-agent-config-store";
import type { MysteryAgentConfigStore } from "../mystery-agent-config-store";
import { nativeLocale } from "../native-i18n";
import { siteAgentMessages } from "../../localization/site-agent";
import {
  OfficialAgentConfigError,
  type OfficialAgentStore
} from "../official-agent-store";
import type { WeMediaAgentConfigStore } from "../wemedia-agent-config-store";
import type { WorkspaceAgentConfigStore } from "../workspace-agent-config-store";
import type { ActiveRun } from "./command-types";
import { rejectedResult } from "./errors";

type OfficialAgentSyncWorkPayload = Extract<
  CommandEnvelope,
  { type: "officialAgent.syncWork" }
>["payload"];

export type OfficialAgentSyncTarget =
  LongAgentId | NonLongExternalAgentWorkType;

export interface OfficialAgentActiveWork {
  workId: string;
  target: OfficialAgentSyncTarget;
  hostId: string;
  scope: OfficialAgentCredentialScope;
}

export interface OfficialAgentDebouncedSync {
  remember(work: OfficialAgentActiveWork): void;
  getActive(): OfficialAgentActiveWork | undefined;
  schedule(): void;
  cancel(): void;
}

export type OfficialAgentFetcher = SiteAgentFetcher;

export interface OfficialAgentCommandContext {
  store: OfficialAgentStore;
  tokenCache: OfficialAgentSessionTokenCache;
  resolveSiteApiKey: () => Promise<string | undefined>;
  request: AntigravityUtilityRequest;
  broadcastEvent: (event: SystemEventEnvelope) => void;
  activeRuns: Map<string, ActiveRun>;
  requireWorkspaceAgentConfigStore: () => WorkspaceAgentConfigStore;
  requireLongAgentConfigStore: () => LongAgentConfigStore;
  requireWeMediaAgentConfigStore?: () => WeMediaAgentConfigStore;
  requireAcademicAgentConfigStore?: () => AcademicAgentConfigStore;
  requireMysteryAgentConfigStore?: () => MysteryAgentConfigStore;
  debouncedSync?: OfficialAgentDebouncedSync | undefined;
  fetch?: OfficialAgentFetcher | undefined;
  siteApiBaseUrl?: string | undefined;
  mainFrame?: boolean | undefined;
  warn?: ((message: string, error?: unknown) => void) | undefined;
}

export interface OfficialAgentBundleContext extends ExternalAgentTeamContext {
  supervisor: {
    requestCommand: AntigravityUtilityRequest;
  };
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
    const code = error.code.startsWith("official_agent.")
      ? error.code
      : `official_agent.${error.code}`;
    return rejectedResult(id, code, error.message);
  }
  return rejectedResult(
    id,
    "official_agent.operation_failed",
    error instanceof Error && error.message
      ? error.message
      : "官方智能体操作失败，请重试。"
  );
}

export async function disconnectOfficialAgent(
  request: AntigravityUtilityRequest,
  warn?: (message: string, error?: unknown) => void,
  walletOnly = false
): Promise<void> {
  try {
    await request(
      "agent",
      officialAgentInternalCommand(
        "agent.official_agent_disconnect",
        walletOnly ? { walletOnly } : {}
      ),
      10_000
    );
  } catch (error) {
    warn?.("DeepWrite failed to disconnect official agent session:", error);
  }
}

export async function clearOfficialAgentAccount(
  ctx: Pick<
    OfficialAgentCommandContext,
    "store" | "tokenCache" | "debouncedSync" | "request" | "warn"
  >
): Promise<void> {
  ctx.debouncedSync?.cancel();
  ctx.tokenCache.invalidate();
  await Promise.all([
    disconnectOfficialAgent(ctx.request, ctx.warn),
    ctx.store.clearSiteAccountState()
  ]);
}

async function requireSiteApiKey(
  ctx: Pick<OfficialAgentCommandContext, "store" | "resolveSiteApiKey">
): Promise<string> {
  const apiKey = (await ctx.resolveSiteApiKey())?.trim();
  ctx.store.setHasSiteApiKeySync(Boolean(apiKey));
  if (!apiKey) {
    throw new OfficialAgentConfigError(
      "missing_site_api_key",
      "请先在「官方小站」配置官方小站 API Key。"
    );
  }
  return apiKey;
}

function accountChanged(): OfficialAgentConfigError {
  return new OfficialAgentConfigError(
    "operation_failed",
    "官方智能体账号或节点已更改，请重试。"
  );
}

export function assertOfficialAgentScope(
  ctx: Pick<OfficialAgentCommandContext, "store" | "tokenCache">,
  scope: OfficialAgentCredentialScope,
  selectedHostId?: string
): void {
  const state = ctx.store.getStateSync();
  if (
    ctx.tokenCache.credentialGeneration !== scope.credentialGeneration ||
    !state.hasSiteApiKey ||
    state.tenantId !== scope.tenantId ||
    (selectedHostId && selectedHostId !== state.selectedHostId)
  )
    throw accountChanged();
}

// Check that ticket metadata matches the route, even without a wallet overview.
// These claims are only hints: the gateway authenticates them before CAS.
function ticketTenant(ticket: SiteModelSessionToken): string {
  try {
    const [prefix, payload, signature, extra] = ticket.token.split(".");
    if (prefix === "dwgt_v1" && payload && signature && extra === undefined) {
      const claims = JSON.parse(
        Buffer.from(payload, "base64url").toString()
      ) as Record<string, unknown>;
      if (
        typeof claims.tenant_id === "string" &&
        claims.tenant_id.trim() &&
        claims.billing_mode === "site_cny" &&
        claims.host_id === ticket.hostId &&
        claims.public_model_id === ticket.publicModelId &&
        claims.upstream_model_id === ticket.upstreamModelId &&
        typeof claims.site_model_id === "string" &&
        claims.site_model_id.trim() &&
        typeof claims.source_id === "string" &&
        claims.source_id.trim()
      )
        return claims.tenant_id;
    }
  } catch {
    /* Do not expose credentials in a parser error. */
  }
  throw new OfficialAgentConfigError(
    "session_token_failed",
    siteAgentMessages[nativeLocale()].session_token_failed
  );
}

export async function resolveSiteModelSession(
  ctx: Pick<
    OfficialAgentCommandContext,
    "store" | "tokenCache" | "resolveSiteApiKey" | "fetch" | "siteApiBaseUrl"
  >,
  input: SiteModelSessionInput,
  expected?: OfficialAgentCredentialScope,
  bindWork = true
): Promise<SiteModelSessionToken & { scope: OfficialAgentCredentialScope }> {
  const generation =
    expected?.credentialGeneration ?? ctx.tokenCache.credentialGeneration;
  const key = await requireSiteApiKey(ctx);
  if (
    generation !== ctx.tokenCache.credentialGeneration ||
    generation !== ctx.tokenCache.bindCredential(key)
  )
    throw accountChanged();
  const ticket = await issueSiteModelSession(key, input, {
    fetcher: ctx.fetch,
    baseUrl: ctx.siteApiBaseUrl
  });
  const tenantId = ticketTenant(ticket);
  const assertCurrent = () => {
    const state = ctx.store.getStateSync();
    if (
      !state.hasSiteApiKey ||
      generation !== ctx.tokenCache.credentialGeneration ||
      (expected && tenantId !== expected.tenantId) ||
      (state.tenantId && state.tenantId !== tenantId)
    )
      throw accountChanged();
  };
  assertCurrent();
  if (bindWork) {
    await ctx.store.recordWorkHostBinding(
      input.workId,
      ticket.hostId,
      assertCurrent,
      { publicModelId: ticket.publicModelId, dwSessionId: input.dwSessionId }
    );
    assertCurrent();
  }
  return { ...ticket, scope: { credentialGeneration: generation, tenantId } };
}

export async function resolveOfficialAgentSessionTicket(
  ctx: Pick<
    OfficialAgentCommandContext,
    "store" | "tokenCache" | "resolveSiteApiKey" | "fetch" | "siteApiBaseUrl"
  >,
  options: {
    hostId?: string | undefined;
    forceRefresh?: boolean | undefined;
    scope?: OfficialAgentCredentialScope | undefined;
  } = {}
): Promise<
  OfficialAgentSessionToken & { scope: OfficialAgentCredentialScope }
> {
  const started = ctx.tokenCache.credentialGeneration;
  const apiKey = await requireSiteApiKey(ctx);
  if (started !== ctx.tokenCache.credentialGeneration) throw accountChanged();
  const generation = ctx.tokenCache.bindCredential(apiKey);
  if (generation !== started) throw accountChanged();
  const state = await ctx.store.getState();
  if (!state.tenantId) throw accountChanged();
  const scope = options.scope ?? {
    credentialGeneration: generation,
    tenantId: state.tenantId
  };
  assertOfficialAgentScope(ctx, scope);
  const hostId = options.hostId?.trim() || state.selectedHostId?.trim();
  if (!hostId) {
    throw new OfficialAgentConfigError(
      "no_host_selected",
      "请先在「官方小站 → 智能体」选择一个可用服务节点。"
    );
  }
  const host = state.hosts.find((item) => item.id === hostId);
  if (host) {
    if (host.maintenanceMode) {
      throw new OfficialAgentConfigError(
        "host_maintenance",
        `当前节点「${host.name}」正在维护中，请切换其他可用节点。`
      );
    }
    if (!host.selectable || host.healthStatus === "offline") {
      throw new OfficialAgentConfigError(
        "host_offline",
        `当前节点「${host.name}」暂时离线，请切换其他可用节点。`
      );
    }
  }
  const ticket = await ctx.tokenCache.getOrIssue(apiKey, hostId, {
    fetcher: ctx.fetch,
    baseUrl: ctx.siteApiBaseUrl,
    forceRefresh: options.forceRefresh
  });
  assertOfficialAgentScope(ctx, scope, options.hostId ? undefined : hostId);
  if (ticket.hostId !== hostId) throw accountChanged();
  return { ...ticket, scope };
}

export async function refreshOfficialAgentOverview(
  ctx: Pick<
    OfficialAgentCommandContext,
    | "store"
    | "tokenCache"
    | "resolveSiteApiKey"
    | "fetch"
    | "siteApiBaseUrl"
    | "warn"
  >
): Promise<OfficialAgentConfigState> {
  const started = ctx.tokenCache.credentialGeneration;
  const apiKey = (await ctx.resolveSiteApiKey())?.trim();
  if (started !== ctx.tokenCache.credentialGeneration) throw accountChanged();
  if (!apiKey) {
    return ctx.store.clearSiteAccountState();
  }
  const generation = ctx.tokenCache.bindCredential(apiKey);
  const assertCurrent = () => {
    if (ctx.tokenCache.credentialGeneration !== generation)
      throw accountChanged();
  };
  ctx.store.setHasSiteApiKeySync(true);
  try {
    const { overview, latencyMs } = await fetchSiteAgentOverview(apiKey, {
      fetcher: ctx.fetch,
      baseUrl: ctx.siteApiBaseUrl
    });
    const { state, shouldPersistPreferredHost } = await ctx.store.applyOverview(
      overview,
      { latencyMs, assertCurrent }
    );
    assertCurrent();
    if (shouldPersistPreferredHost && state.selectedHostId) {
      void setSiteAgentPreferredHost(apiKey, state.selectedHostId, {
        fetcher: ctx.fetch,
        baseUrl: ctx.siteApiBaseUrl
      }).catch((error: unknown) => {
        ctx.warn?.("DeepWrite failed to sync default preferred host:", error);
      });
    }
    return state;
  } catch (error) {
    assertCurrent();
    await ctx.store.updateSnapshot({
      connectionStatus: "error",
      latencyMs: undefined,
      lastError:
        error instanceof Error && error.message
          ? error.message
          : "刷新官方智能体概览失败。"
    });
    throw error;
  }
}

export async function fetchOfficialAgentMappingBundle(
  request: AntigravityUtilityRequest,
  mappingPayload: ExternalAgentMappingPayload
): Promise<OfficialAgentMappingBundle> {
  const corePayload = {
    ...mappingPayload,
    members: mappingPayload.members.map(
      ({ id, name, description, prompt, mcp, tools }) => ({
        id,
        name,
        description,
        prompt,
        mcp,
        ...(tools ? { tools } : {})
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

export async function prepareOfficialAgentMappingBundle(
  ctx: OfficialAgentBundleContext,
  payload: SessionPromptCommandPayload,
  locale: PromptLocale,
  shortProfile:
    ShortWorkspaceAgentProfile | ScriptWorkspaceAgentProfile | undefined,
  longProfile: LongAgentProfile | undefined,
  wemediaProfile?: WeMediaAgentProfile | undefined,
  presetManagement?: PresetManagementRuntimeContext | undefined,
  academicProfile?: AcademicAgentProfile | undefined,
  mysteryProfile?: MysteryAgentProfile | undefined
): Promise<{
  bundle: OfficialAgentMappingBundle;
  target: OfficialAgentSyncTarget;
}> {
  const request = ctx.supervisor.requestCommand.bind(ctx.supervisor);
  const {
    longWorkspace,
    shortWorkspace,
    scriptWorkspace,
    wemediaWorkspace,
    academicWorkspace,
    mysteryWorkspace
  } = payload.workspaceContext ?? {};
  let mappingPayload: ExternalAgentMappingPayload;
  let target: OfficialAgentSyncTarget;

  if (longWorkspace && longProfile) {
    const { bookId } = longWorkspace;
    const { members, profile } = await resolveExternalAgentTeam(
      ctx,
      payload.agentTeamMode,
      longProfile,
      bookId,
      locale
    );
    mappingPayload = buildExternalAgentMappingPayload(
      { workId: bookId, workType: "long" },
      profile.systemPrompt,
      locale,
      members,
      "official-agent",
      presetManagement
    );
    target = longProfile.id;
  } else if (shortWorkspace && shortProfile?.id === "short") {
    const { workId } = AntigravityWorkInputSchema.parse({
      workId: shortWorkspace.id
    });
    const { members, profile } = await resolveExternalAgentTeam(
      ctx,
      payload.agentTeamMode,
      shortProfile,
      workId,
      locale
    );
    mappingPayload = buildExternalAgentMappingPayload(
      { workId, workType: "short" },
      profile.systemPrompt,
      locale,
      members,
      "official-agent",
      presetManagement
    );
    target = "short";
  } else if (scriptWorkspace && shortProfile?.id === "script") {
    const { workId } = AntigravityWorkInputSchema.parse({
      workId: scriptWorkspace.id
    });
    const { members, profile } = await resolveExternalAgentTeam(
      ctx,
      payload.agentTeamMode,
      shortProfile,
      workId,
      locale
    );
    const mainPrompt = appendExternalWorkHardConstraints(
      "script",
      profile.systemPrompt,
      locale
    );
    mappingPayload = buildExternalAgentMappingPayload(
      { workId, workType: "script" },
      mainPrompt,
      locale,
      members,
      "official-agent",
      presetManagement
    );
    target = "script";
  } else if (wemediaWorkspace && wemediaProfile) {
    const { workId } = AntigravityWorkInputSchema.parse({
      workId: wemediaWorkspace.id
    });
    const { members, profile } = await resolveExternalAgentTeam(
      ctx,
      payload.agentTeamMode,
      wemediaProfile,
      workId,
      locale
    );
    mappingPayload = buildExternalAgentMappingPayload(
      { workId, workType: "wemedia" },
      profile.systemPrompt,
      locale,
      members,
      "official-agent",
      presetManagement
    );
    target = "wemedia";
  } else if (academicWorkspace && academicProfile) {
    const { workId } = AntigravityWorkInputSchema.parse({
      workId: academicWorkspace.id
    });
    const { members, profile } = await resolveExternalAgentTeam(
      ctx,
      payload.agentTeamMode,
      academicProfile,
      workId,
      locale
    );
    const mainPrompt = appendExternalWorkHardConstraints(
      "academic",
      profile.systemPrompt,
      locale,
      { citationStyle: academicWorkspace.citationStyle }
    );
    mappingPayload = buildExternalAgentMappingPayload(
      { workId, workType: "academic" },
      mainPrompt,
      locale,
      members,
      "official-agent"
    );
    target = "academic";
  } else if (mysteryWorkspace && mysteryProfile) {
    const workId = MysteryBookIdSchema.pipe(
      AntigravityWorkInputSchema.shape.workId
    ).parse(mysteryWorkspace.bookId);
    const { members, profile } = await resolveExternalAgentTeam(
      ctx,
      payload.agentTeamMode,
      mysteryProfile,
      workId,
      locale
    );
    const mainPrompt = appendExternalWorkHardConstraints(
      "mystery",
      profile.systemPrompt,
      locale,
      {
        narrativePerson:
          mysteryWorkspace.workspaceIndex.boardSpec.narrativePerson
      }
    );
    mappingPayload = buildExternalAgentMappingPayload(
      { workId, workType: "mystery" },
      mainPrompt,
      locale,
      members,
      "official-agent",
      presetManagement
    );
    target = "mystery";
  } else {
    throw new OfficialAgentConfigError(
      "work_required",
      siteAgentMessages[locale].work_required
    );
  }

  const bundle = await fetchOfficialAgentMappingBundle(request, mappingPayload);
  if (bundle.workId !== mappingPayload.workId) throw accountChanged();
  return { bundle, target };
}

export async function syncOfficialAgentWork(
  ctx: Pick<
    OfficialAgentCommandContext,
    | "store"
    | "tokenCache"
    | "resolveSiteApiKey"
    | "request"
    | "requireWorkspaceAgentConfigStore"
    | "requireLongAgentConfigStore"
    | "requireWeMediaAgentConfigStore"
    | "requireAcademicAgentConfigStore"
    | "requireMysteryAgentConfigStore"
    | "debouncedSync"
    | "fetch"
    | "siteApiBaseUrl"
  >,
  input: OfficialAgentSyncWorkPayload,
  scheduled?: OfficialAgentActiveWork
): Promise<OfficialAgentSyncWorkResult> {
  if (scheduled) {
    assertOfficialAgentScope(ctx, scheduled.scope, scheduled.hostId);
    if (
      input.workId !== scheduled.workId ||
      ctx.debouncedSync?.getActive() !== scheduled
    )
      throw accountChanged();
  }
  const ticket = await resolveOfficialAgentSessionTicket(ctx, {
    scope: scheduled?.scope
  });
  const checkUpload = () => {
    assertOfficialAgentScope(ctx, ticket.scope, ticket.hostId);
    if (scheduled && ctx.debouncedSync?.getActive() !== scheduled)
      throw accountChanged();
  };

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
      locale,
      undefined,
      "official-agent"
    );
    activeTarget = input.longAgentId;
  } else {
    const workType = input.workType ?? "short";
    const workId =
      workType === "mystery"
        ? MysteryBookIdSchema.pipe(
            AntigravityWorkInputSchema.shape.workId
          ).parse(input.workId)
        : AntigravityWorkInputSchema.parse({ workId: input.workId }).workId;
    if (workType === "wemedia" && !ctx.requireWeMediaAgentConfigStore) {
      throw new OfficialAgentConfigError(
        "operation_failed",
        "自媒体智能体设置存储尚未初始化。"
      );
    }
    if (workType === "academic" && !ctx.requireAcademicAgentConfigStore) {
      throw new OfficialAgentConfigError(
        "operation_failed",
        "学术智能体设置存储尚未初始化。"
      );
    }
    if (workType === "mystery" && !ctx.requireMysteryAgentConfigStore) {
      throw new OfficialAgentConfigError(
        "operation_failed",
        "剧本杀智能体设置存储尚未初始化。"
      );
    }
    const profile =
      workType === "wemedia"
        ? await ctx.requireWeMediaAgentConfigStore!().resolve("wemedia")
        : workType === "academic"
          ? await ctx.requireAcademicAgentConfigStore!().resolve("academic")
          : workType === "mystery"
            ? await ctx.requireMysteryAgentConfigStore!().resolve("mystery")
            : workType === "script"
              ? await ctx
                  .requireWorkspaceAgentConfigStore()
                  .resolve("script", "script")
              : await ctx
                  .requireWorkspaceAgentConfigStore()
                  .resolve("short", "short");
    const hardConstraints = await resolveExternalWorkHardConstraints(
      ctx.request,
      workType,
      workId
    );
    const mainPrompt = appendExternalWorkHardConstraints(
      workType,
      profile.systemPrompt,
      locale,
      hardConstraints
    );
    mappingPayload = buildExternalAgentMappingPayload(
      { workId, workType },
      mainPrompt,
      locale,
      undefined,
      "official-agent"
    );
    activeTarget = workType;
  }

  const bundle = await fetchOfficialAgentMappingBundle(
    ctx.request,
    mappingPayload
  );
  const currentKey = await requireSiteApiKey(ctx);
  ctx.tokenCache.bindCredential(currentKey);
  checkUpload();
  if (bundle.workId !== input.workId) throw accountChanged();
  const syncResult = await ctx.request(
    "agent",
    officialAgentInternalCommand("agent.official_agent_sync", {
      scope: ticket.scope,
      hostId: ticket.hostId,
      wsUrl: ticket.wsUrl,
      token: ticket.token,
      tokenExpiresAt: ticket.expiresAt,
      workId: bundle.workId,
      treeHash: bundle.treeHash,
      sources: bundle.sources
    }),
    OFFICIAL_AGENT_HANDSHAKE_BUDGET_MS + 60_000
  );
  if (syncResult.status !== "accepted") {
    throw new OfficialAgentConfigError(
      "operation_failed",
      syncResult.error.message || "同步作品到官方智能体云端失败。"
    );
  }
  const parsed = OfficialAgentSyncWorkResultSchema.parse(syncResult.payload);
  await ctx.store.recordWorkHostBinding(
    bundle.workId,
    ticket.hostId,
    checkUpload
  );
  checkUpload();
  if (!scheduled)
    ctx.debouncedSync?.remember({
      workId: bundle.workId,
      target: activeTarget,
      hostId: ticket.hostId,
      scope: ticket.scope
    });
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
    remember(work) {
      if (timer) clearTimeout(timer);
      timer = undefined;
      active = work;
    },
    getActive() {
      return active;
    },
    schedule() {
      const target = active;
      if (!target) return;
      if (timer) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        timer = undefined;
        void Promise.resolve()
          .then(() => (active === target ? syncFn(target) : undefined))
          .catch((error: unknown) => {
            warn("DeepWrite official agent debounced pre-sync failed:", error);
          });
      }, delayMs);
      timer.unref?.();
    },
    cancel() {
      active = undefined;
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
    }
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
      "official_agent.untrusted_frame",
      "官方智能体操作仅允许从应用主界面发起。"
    );
  }
  const accepted = (payload: unknown): CommandResult => ({
    status: "accepted",
    requestId: command.id,
    payload
  });

  try {
    switch (command.type) {
      case "officialAgent.getState": {
        const apiKey = (await ctx.resolveSiteApiKey())?.trim();
        ctx.store.setHasSiteApiKeySync(Boolean(apiKey));
        return accepted(await ctx.store.getState());
      }

      case "officialAgent.getOverview":
      case "officialAgent.refresh": {
        const state = await refreshOfficialAgentOverview(ctx);
        return accepted(state);
      }

      case "officialAgent.selectHost": {
        const apiKey = await requireSiteApiKey(ctx);
        const hostId = command.payload.hostId.trim();
        const current = await ctx.store.getState();
        const host = current.hosts.find((item) => item.id === hostId);
        if (host) {
          if (host.maintenanceMode) {
            throw new OfficialAgentConfigError(
              "host_maintenance",
              `节点「${host.name}」正在维护中，请选择其他在线节点。`
            );
          }
          if (!host.selectable || host.healthStatus === "offline") {
            throw new OfficialAgentConfigError(
              "host_offline",
              `节点「${host.name}」当前离线，请选择其他在线节点。`
            );
          }
        }
        await setSiteAgentPreferredHost(apiKey, hostId, {
          fetcher: ctx.fetch,
          baseUrl: ctx.siteApiBaseUrl
        });
        if (current.selectedHostId && current.selectedHostId !== hostId) {
          ctx.debouncedSync?.cancel();
          ctx.tokenCache.clearHostTickets();
          await disconnectOfficialAgent(ctx.request, ctx.warn, true);
        }
        const nextState = await ctx.store.selectHost(hostId);
        return accepted(nextState);
      }

      case "officialAgent.transferQuota": {
        const apiKey = await requireSiteApiKey(ctx);
        const { tenantId } = command.payload;
        const generation = ctx.tokenCache.bindCredential(apiKey);
        if (tenantId) {
          // Verify the actual credential owner even when the renderer restored a cached overview.
          const { overview } = await fetchSiteAgentOverview(apiKey, {
            fetcher: ctx.fetch,
            baseUrl: ctx.siteApiBaseUrl
          });
          if (overview.tenantId !== tenantId) throw accountChanged();
          assertOfficialAgentScope(ctx, {
            credentialGeneration: generation,
            tenantId
          });
        }
        const result = await transferSiteAgentQuota(apiKey, command.payload, {
          fetcher: ctx.fetch,
          baseUrl: ctx.siteApiBaseUrl
        });
        if (ctx.tokenCache.credentialGeneration === generation) {
          await ctx.store.applyTransferBalances(
            result.modelQuota,
            result.agentWallet
          );
        }
        return accepted(result);
      }

      case "officialAgent.listTransfers": {
        const apiKey = await requireSiteApiKey(ctx);
        const list = await listSiteAgentTransfers(apiKey, command.payload, {
          fetcher: ctx.fetch,
          baseUrl: ctx.siteApiBaseUrl
        });
        return accepted(list);
      }

      case "officialAgent.listHostProjects": {
        const apiKey = await requireSiteApiKey(ctx);
        const projects = await listSiteAgentHostProjects(
          apiKey,
          command.payload.hostId,
          {
            fetcher: ctx.fetch,
            baseUrl: ctx.siteApiBaseUrl
          }
        );
        return accepted(projects);
      }

      case "officialAgent.deleteHostProject": {
        const apiKey = await requireSiteApiKey(ctx);
        const deleted = await deleteSiteAgentHostProject(
          apiKey,
          command.payload.hostId,
          command.payload.workId,
          {
            fetcher: ctx.fetch,
            baseUrl: ctx.siteApiBaseUrl
          }
        );
        return accepted(deleted);
      }

      case "officialAgent.testConnection": {
        await ctx.store.updateSnapshot({
          connectionStatus: "connecting",
          lastError: undefined
        });
        let stage: "ticket_error" | "connection_failed" = "ticket_error";
        try {
          const ticket = await resolveOfficialAgentSessionTicket(ctx, {
            hostId: command.payload.hostId,
            forceRefresh: true
          });
          stage = "connection_failed";
          const pingCommandResult = await ctx.request(
            "agent",
            officialAgentInternalCommand("agent.official_agent_ping", {
              scope: ticket.scope,
              hostId: ticket.hostId,
              wsUrl: ticket.wsUrl,
              token: ticket.token,
              tokenExpiresAt: ticket.expiresAt
            }),
            OFFICIAL_AGENT_TEST_TIMEOUT_MS
          );
          if (pingCommandResult.status !== "accepted") {
            const state = await ctx.store.updateSnapshot({
              connectionStatus: "error",
              latencyMs: undefined,
              lastErrorCode:
                OfficialAgentConnectionErrorCodeSchema.safeParse(
                  pingCommandResult.error.code
                ).data ?? "connection_failed",
              lastError:
                pingCommandResult.error.message ||
                "官方智能体节点连接测试失败。"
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
              lastErrorCode: "connection_failed",
              lastError: "官方智能体节点连接测试未通过。"
            });
            return accepted(state);
          }
          const state = await ctx.store.updateSnapshot({
            connectionStatus: "connected",
            latencyMs: ping.latencyMs,
            lastError: undefined,
            ...(ping.tenantId ? { tenantId: ping.tenantId } : {}),
            ...(ping.keyName ? { keyName: ping.keyName } : {})
          });
          return accepted(state);
        } catch (error) {
          const state = await ctx.store.updateSnapshot({
            connectionStatus: "error",
            latencyMs: undefined,
            lastErrorCode: stage,
            lastError:
              error instanceof Error && error.message
                ? error.message
                : "官方智能体节点连接测试失败。"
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
            "official_agent.work_busy",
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
          const state = await ctx.store.getState();
          const binding = state.workHostBindings[command.payload.workId];
          const boundHostId =
            binding?.hostId ?? state.selectedHostId ?? undefined;
          if (boundHostId) {
            try {
              const ticket = binding?.siteModel
                ? await resolveSiteModelSession(
                    ctx,
                    { ...binding.siteModel, workId: command.payload.workId },
                    undefined,
                    false
                  )
                : await resolveOfficialAgentSessionTicket(ctx, {
                    hostId: boundHostId
                  });
              // A newly routed host cannot acknowledge another node's dirty files.
              if (ticket.hostId !== boundHostId) throw accountChanged();
              const ackResult = await ctx.request(
                "agent",
                officialAgentInternalCommand(
                  "agent.official_agent_writeback_ack",
                  {
                    ...("publicModelId" in ticket
                      ? { siteModel: SiteModelRouteSchema.parse(ticket) }
                      : {}),
                    scope: ticket.scope,
                    hostId: ticket.hostId,
                    wsUrl: ticket.wsUrl,
                    token: ticket.token,
                    tokenExpiresAt: ticket.expiresAt,
                    workId: command.payload.workId,
                    ackEntries: parsed.ackEntries,
                    discardPaths: parsed.discardPaths
                  }
                ),
                OFFICIAL_AGENT_HANDSHAKE_BUDGET_MS + 60_000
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

      case "officialAgent.issueSiteModelSession":
        // Only the internal bridge may issue a ticket for an accepted Agent run.
        return rejectedResult(
          command.id,
          "official_agent.untrusted_frame",
          "Internal agent command only."
        );
      case "officialAgent.refreshSessionToken": {
        const ticket = await resolveOfficialAgentSessionTicket(ctx, {
          hostId: command.payload.hostId,
          scope: command.payload.scope,
          forceRefresh: command.payload.forceRefresh ?? true
        });
        return accepted(ticket);
      }

      default:
        return undefined;
    }
  } catch (error) {
    return rejectedOfficialAgentCommand(command.id, error);
  }
}
