import { createHash, randomUUID } from "node:crypto";
import {
  OfficialAgentDeleteHostProjectResultSchema,
  OfficialAgentHostProjectsResultSchema,
  OfficialAgentOverviewSchema,
  OfficialAgentSessionTokenSchema,
  SiteModelSessionInputSchema,
  SiteModelSessionTokenSchema,
  type SiteModelSessionInput,
  type SiteModelSessionToken,
  OfficialAgentTransferListSchema,
  OfficialAgentTransferResultSchema,
  type OfficialAgentDeleteHostProjectResult,
  type OfficialAgentHostProjectsResult,
  type OfficialAgentListTransfersInput,
  type OfficialAgentOverview,
  type OfficialAgentSessionToken,
  type OfficialAgentTransferInput,
  type OfficialAgentTransferList,
  type OfficialAgentTransferResult
} from "@deepwrite/contracts";
import { isRecord } from "@deepwrite/shared";
import { redactOfficialAgentDiagnostic } from "../official-agent-diagnostic";
import {
  siteAgentMessage,
  siteAgentMessages
} from "../localization/site-agent";
import { nativeLocale } from "./native-i18n";
import { deepWriteSiteOfficialGatewayBaseUrl } from "./deepwrite-site-official-model-config";
import {
  OfficialAgentConfigError,
  type OfficialAgentErrorCode
} from "./official-agent-store";

const SITE_AGENT_HTTP_TIMEOUT_MS = 15_000;
const SITE_AGENT_MAX_RESPONSE_BYTES = 1_024 * 1_024;
export const SESSION_TOKEN_REFRESH_MARGIN_MS = 120_000;

export type SiteAgentFetcher = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

export interface SiteAgentRequestOptions {
  fetcher?: SiteAgentFetcher | undefined;
  baseUrl?: string | undefined;
}

const KNOWN_ERROR_CODES = new Set<OfficialAgentErrorCode>([
  "missing_site_api_key",
  "invalid_api_key",
  "model_not_found",
  "model_not_agent_host",
  "model_pricing_unavailable",
  "site_insufficient_balance",
  "no_available_agent_host",
  "all_projects_busy",
  "no_host_selected",
  "host_not_found",
  "host_disabled",
  "host_maintenance",
  "host_offline",
  "transfer_disabled",
  "invalid_amount",
  "below_min_transfer",
  "above_max_transfer",
  "unlimited_key_not_transferable",
  "insufficient_model_balance",
  "key_in_use",
  "idempotency_conflict",
  "project_in_use",
  "invalid_work_id",
  "host_proxy_failed",
  "session_token_failed",
  "site_unavailable",
  "operation_failed"
]);

const ERROR_FALLBACK_MESSAGES: Partial<Record<OfficialAgentErrorCode, string>> =
  {
    invalid_api_key: "官方小站 API Key 无效、已停用或已过期，请重新配置。",
    host_not_found: "所选云端智能体节点不存在。",
    host_disabled: "所选云端智能体节点已停用。",
    host_maintenance: "所选云端智能体节点正在维护中，请切换其他节点。",
    host_offline: "所选云端智能体节点当前离线，请切换其他节点。",
    transfer_disabled: "当前暂未开放模型余额向云端智能体转额。",
    invalid_amount: "转入金额无效，请输入大于 0 的人民币金额。",
    below_min_transfer: "转入金额低于单次最小转额限制。",
    above_max_transfer: "转入金额超过单次最大转额限制。",
    unlimited_key_not_transferable: "无限额度密钥不支持单向转入云端智能体。",
    insufficient_model_balance: "官方小站模型可用余额不足。",
    key_in_use: "当前密钥正在执行模型请求，请等待结束后再操作。",
    idempotency_conflict: "重复提交的幂等键参数不一致，请重试。",
    project_in_use: "该作品正在执行云端智能体任务，请先取消后再清理。",
    invalid_work_id: "作品标识格式无效。",
    host_proxy_failed: "连接云端节点失败，请稍后重试。",
    session_token_failed: "签发节点会话票据失败，请稍后重试。",
    site_unavailable: "官方小站服务暂时不可用，请稍后重试。"
  };

export function deepWriteSiteAgentBaseUrl(rawBaseUrl?: string): string {
  return `${deepWriteSiteOfficialGatewayBaseUrl("openai-completions", rawBaseUrl)}/site/agent`;
}

function mapErrorCode(
  rawCode: unknown,
  status: number
): OfficialAgentErrorCode {
  if (typeof rawCode === "string") {
    if (KNOWN_ERROR_CODES.has(rawCode as OfficialAgentErrorCode)) {
      return rawCode as OfficialAgentErrorCode;
    }
    if (rawCode === "not_found") return "host_not_found";
    if (rawCode === "invalid_host_id") return "no_host_selected";
  }
  if (status === 401) return "invalid_api_key";
  if (status === 409) return "operation_failed";
  if (status >= 500) return "site_unavailable";
  return "operation_failed";
}

function extractRemoteError(
  payload: unknown,
  status: number,
  apiKey: string
): OfficialAgentConfigError {
  const errObj =
    isRecord(payload) && isRecord(payload.error) ? payload.error : undefined;
  const code = mapErrorCode(errObj?.code, status);
  const remoteMessage =
    typeof errObj?.message === "string" && errObj.message.trim()
      ? redactOfficialAgentDiagnostic(errObj.message.trim(), [apiKey]).slice(
          0,
          300
        )
      : undefined;
  return new OfficialAgentConfigError(
    code,
    (code !== "session_token_failed" &&
      siteAgentMessage(code, nativeLocale())) ||
      remoteMessage ||
      ERROR_FALLBACK_MESSAGES[code] ||
      `官方小站请求失败（HTTP ${status}）。`
  );
}

function unwrapDataEnvelope(payload: unknown): unknown {
  if (isRecord(payload) && "data" in payload) {
    return payload.data;
  }
  return payload;
}

function mapModelQuotaSummary(raw: unknown) {
  const obj = isRecord(raw) ? raw : {};
  return {
    currency: obj.currency === "CNY" ? "CNY" : "CNY",
    status:
      typeof obj.status === "string" && obj.status ? obj.status : "active",
    unlimited: obj.unlimited === true,
    total: typeof obj.total === "string" ? obj.total : null,
    used: typeof obj.used === "string" ? obj.used : "0",
    remaining: typeof obj.remaining === "string" ? obj.remaining : null,
    ...(typeof obj.target_revision === "string" && obj.target_revision
      ? { targetRevision: obj.target_revision }
      : {})
  };
}

function mapWallet(raw: unknown) {
  const obj = isRecord(raw) ? raw : {};
  return {
    currency: "USD" as const,
    status: obj.status === "frozen" ? ("frozen" as const) : ("active" as const),
    totalCredited:
      typeof obj.total_credited === "string" ? obj.total_credited : "0",
    used: typeof obj.used === "string" ? obj.used : "0",
    reserved: typeof obj.reserved === "string" ? obj.reserved : "0",
    available: typeof obj.available === "string" ? obj.available : "0",
    debt: typeof obj.debt === "string" ? obj.debt : "0",
    lastSelectedHostId:
      typeof obj.last_selected_host_id === "string" &&
      obj.last_selected_host_id.trim()
        ? obj.last_selected_host_id.trim()
        : null
  };
}

function mapHostModel(raw: unknown) {
  const obj = isRecord(raw) ? raw : {};
  const pricing = isRecord(obj.pricing_usd_per_million)
    ? obj.pricing_usd_per_million
    : undefined;
  const thoughtLevels = Array.isArray(obj.thoughtLevels)
    ? obj.thoughtLevels
        .filter((item): item is Record<string, unknown> => isRecord(item))
        .map((item) => {
          const id = typeof item.id === "string" ? item.id.trim() : "";
          const name =
            typeof item.name === "string" && item.name.trim()
              ? item.name.trim()
              : id;
          return { id, name };
        })
        .filter((item) => item.id.length > 0)
    : [];
  return {
    id: typeof obj.id === "string" ? obj.id : "",
    name:
      typeof obj.name === "string" && obj.name
        ? obj.name
        : typeof obj.id === "string"
          ? obj.id
          : "",
    thoughtLevels,
    ...(typeof obj.defaultThoughtLevel === "string" && obj.defaultThoughtLevel
      ? { defaultThoughtLevel: obj.defaultThoughtLevel }
      : {}),
    ...(pricing
      ? {
          pricingUsdPerMillion: {
            input: typeof pricing.input === "string" ? pricing.input : "",
            output: typeof pricing.output === "string" ? pricing.output : "",
            cacheRead:
              typeof pricing.cache_read === "string" ? pricing.cache_read : "0",
            cacheWrite:
              typeof pricing.cache_write === "string"
                ? pricing.cache_write
                : "0"
          }
        }
      : {}),
    ...(typeof obj.priced === "boolean" ? { priced: obj.priced } : {})
  };
}

function mapHost(raw: unknown) {
  const obj = isRecord(raw) ? raw : {};
  return {
    id: typeof obj.id === "string" ? obj.id : "",
    name: typeof obj.name === "string" ? obj.name : "",
    region: typeof obj.region === "string" ? obj.region : "",
    description: typeof obj.description === "string" ? obj.description : "",
    publicWsUrl: typeof obj.public_ws_url === "string" ? obj.public_ws_url : "",
    healthStatus:
      obj.health_status === "online" ||
      obj.health_status === "degraded" ||
      obj.health_status === "offline" ||
      obj.health_status === "unknown"
        ? obj.health_status
        : "unknown",
    maintenanceMode: obj.maintenance_mode === true,
    selectable: obj.selectable === true,
    activeRuns: typeof obj.active_runs === "number" ? obj.active_runs : 0,
    maxConcurrentRuns:
      typeof obj.max_concurrent_runs === "number" && obj.max_concurrent_runs > 0
        ? obj.max_concurrent_runs
        : 1,
    queuedRuns: typeof obj.queued_runs === "number" ? obj.queued_runs : 0,
    maxQueueSize:
      typeof obj.max_queue_size === "number" && obj.max_queue_size >= 0
        ? obj.max_queue_size
        : 0,
    maxTenantConcurrentRuns:
      typeof obj.max_tenant_concurrent_runs === "number" &&
      obj.max_tenant_concurrent_runs > 0
        ? obj.max_tenant_concurrent_runs
        : 1,
    queueTimeoutSeconds:
      typeof obj.queue_timeout_seconds === "number" &&
      obj.queue_timeout_seconds > 0
        ? obj.queue_timeout_seconds
        : 300,
    maxProjectsPerUser:
      typeof obj.max_projects_per_user === "number" &&
      obj.max_projects_per_user > 0
        ? obj.max_projects_per_user
        : 5,
    models: Array.isArray(obj.models) ? obj.models.map(mapHostModel) : []
  };
}

async function requestSiteAgentJson(
  apiKey: string,
  path: string,
  init: RequestInit,
  options: SiteAgentRequestOptions = {}
): Promise<{ data: unknown; latencyMs: number }> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new OfficialAgentConfigError(
      "missing_site_api_key",
      "请先在「官方小站」配置官方小站 API Key。"
    );
  }
  const fetcher = options.fetcher ?? globalThis.fetch;
  const root = deepWriteSiteOfficialGatewayBaseUrl(
    "openai-completions",
    options.baseUrl
  );
  const url = `${root}/site${path.startsWith("/models/") ? "" : "/agent"}${path}`;
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    SITE_AGENT_HTTP_TIMEOUT_MS
  );
  timeout.unref?.();
  const startedAt = Date.now();
  let response: Response;
  let text: string;
  let latencyMs: number;
  try {
    response = await fetcher(url, {
      ...init,
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        Authorization: `Bearer ${trimmedKey}`,
        ...(init.headers ?? {})
      }
    });
    latencyMs = Math.max(0, Date.now() - startedAt);
    const declaredLength = Number(response.headers.get("content-length"));
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > SITE_AGENT_MAX_RESPONSE_BYTES
    ) {
      throw new OfficialAgentConfigError(
        "site_unavailable",
        "官方小站返回数据超过大小限制。"
      );
    }
    // Keep the HTTP deadline active until the complete ticket/response arrives.
    text = await response.text();
  } catch (error) {
    if (error instanceof OfficialAgentConfigError) throw error;
    const timedOut =
      controller.signal.aborted ||
      (error instanceof Error && error.name === "AbortError");
    const reason = timedOut
      ? "连接官方小站服务超时，请稍后重试。"
      : "无法连接官方小站服务，请检查网络后重试。";
    const detail =
      error instanceof Error
        ? redactOfficialAgentDiagnostic(
            [
              error.message,
              error.cause instanceof Error ? error.cause.message : undefined
            ]
              .filter(Boolean)
              .join(": "),
            [trimmedKey, url]
          )
        : "";
    throw new OfficialAgentConfigError(
      "site_unavailable",
      detail ? `${reason} (${detail})` : reason
    );
  } finally {
    clearTimeout(timeout);
  }

  if (Buffer.byteLength(text, "utf8") > SITE_AGENT_MAX_RESPONSE_BYTES) {
    throw new OfficialAgentConfigError(
      "site_unavailable",
      "官方小站返回数据超过大小限制。"
    );
  }

  let parsed: unknown;
  try {
    parsed = text ? (JSON.parse(text) as unknown) : {};
  } catch {
    if (!response.ok) {
      throw extractRemoteError(undefined, response.status, trimmedKey);
    }
    throw new OfficialAgentConfigError(
      "site_unavailable",
      "官方小站返回的数据格式无效。"
    );
  }

  if (!response.ok) {
    throw extractRemoteError(parsed, response.status, trimmedKey);
  }

  return { data: unwrapDataEnvelope(parsed), latencyMs };
}

export async function fetchSiteAgentOverview(
  apiKey: string,
  options: SiteAgentRequestOptions = {}
): Promise<{ overview: OfficialAgentOverview; latencyMs: number }> {
  const { data, latencyMs } = await requestSiteAgentJson(
    apiKey,
    "/overview",
    { method: "GET" },
    options
  );
  if (!isRecord(data)) {
    throw new OfficialAgentConfigError(
      "site_unavailable",
      "官方小站智能体概览响应格式无效。"
    );
  }
  const policy = isRecord(data.transfer_policy) ? data.transfer_policy : {};
  const overview = OfficialAgentOverviewSchema.parse({
    queriedAt:
      typeof data.queried_at === "string" && data.queried_at
        ? data.queried_at
        : new Date().toISOString(),
    tenantId: typeof data.tenant_id === "string" ? data.tenant_id : "",
    keyName: typeof data.key_name === "string" ? data.key_name : "",
    modelQuota: mapModelQuotaSummary(data.model_quota),
    agentWallet: mapWallet(data.agent_wallet),
    transferPolicy: {
      enabled: policy.enabled === true,
      cnyPerUsd:
        typeof policy.cny_per_usd === "string" ? policy.cny_per_usd : "",
      cnyPerUsdMicros:
        typeof policy.cny_per_usd_micros === "number" &&
        Number.isSafeInteger(policy.cny_per_usd_micros) &&
        policy.cny_per_usd_micros > 0
          ? policy.cny_per_usd_micros
          : undefined,
      minTransferCny:
        typeof policy.min_transfer_cny === "string"
          ? policy.min_transfer_cny
          : "1",
      maxTransferCny:
        typeof policy.max_transfer_cny === "string"
          ? policy.max_transfer_cny
          : "10000",
      minStartBalanceUsd:
        typeof policy.min_start_balance_usd === "string"
          ? policy.min_start_balance_usd
          : "0.01"
    },
    hosts: Array.isArray(data.hosts) ? data.hosts.map(mapHost) : []
  });
  return { overview, latencyMs };
}

export async function transferSiteAgentQuota(
  apiKey: string,
  input: OfficialAgentTransferInput,
  options: SiteAgentRequestOptions = {}
): Promise<OfficialAgentTransferResult> {
  const { data } = await requestSiteAgentJson(
    apiKey,
    "/transfer",
    {
      method: "POST",
      body: JSON.stringify({
        amount_cny: input.amountCny,
        idempotency_key: input.idempotencyKey
      })
    },
    options
  );
  if (!isRecord(data)) {
    throw new OfficialAgentConfigError(
      "site_unavailable",
      "官方小站单向转额响应格式无效。"
    );
  }
  return OfficialAgentTransferResultSchema.parse({
    transferId: typeof data.transfer_id === "string" ? data.transfer_id : "",
    idempotencyKey:
      typeof data.idempotency_key === "string"
        ? data.idempotency_key
        : input.idempotencyKey,
    cnyDeducted:
      typeof data.cny_deducted === "string" ? data.cny_deducted : "0",
    usdCredited:
      typeof data.usd_credited === "string" ? data.usd_credited : "0",
    cnyPerUsd: typeof data.cny_per_usd === "string" ? data.cny_per_usd : "0",
    modelQuota: mapModelQuotaSummary(data.model_quota),
    agentWallet: mapWallet(data.agent_wallet)
  });
}

export async function listSiteAgentTransfers(
  apiKey: string,
  input: OfficialAgentListTransfersInput = {},
  options: SiteAgentRequestOptions = {}
): Promise<OfficialAgentTransferList> {
  const query = new URLSearchParams();
  if (input.limit !== undefined) {
    query.set("limit", String(input.limit));
  }
  if (input.before) {
    query.set("before", input.before);
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  const { data } = await requestSiteAgentJson(
    apiKey,
    `/transfers${suffix}`,
    { method: "GET" },
    options
  );
  if (!isRecord(data)) {
    throw new OfficialAgentConfigError(
      "site_unavailable",
      "官方小站转额记录响应格式无效。"
    );
  }
  const items = Array.isArray(data.items)
    ? data.items.map((raw) => {
        const item = isRecord(raw) ? raw : {};
        return {
          transferId:
            typeof item.transfer_id === "string" ? item.transfer_id : "",
          idempotencyKey:
            typeof item.idempotency_key === "string"
              ? item.idempotency_key
              : "",
          cnyDeducted:
            typeof item.cny_deducted === "string" ? item.cny_deducted : "0",
          cnyMicros: typeof item.cny_micros === "number" ? item.cny_micros : 0,
          usdCredited:
            typeof item.usd_credited === "string" ? item.usd_credited : "0",
          usdMicros: typeof item.usd_micros === "number" ? item.usd_micros : 0,
          cnyPerUsd:
            typeof item.cny_per_usd === "string" ? item.cny_per_usd : "0",
          createdAt: typeof item.created_at === "string" ? item.created_at : ""
        };
      })
    : [];
  return OfficialAgentTransferListSchema.parse({
    items,
    nextBefore:
      typeof data.next_before === "string" && data.next_before
        ? data.next_before
        : null
  });
}

export async function setSiteAgentPreferredHost(
  apiKey: string,
  hostId: string,
  options: SiteAgentRequestOptions = {}
): Promise<{ hostId: string }> {
  const { data } = await requestSiteAgentJson(
    apiKey,
    "/preferences/host",
    {
      method: "PUT",
      body: JSON.stringify({ host_id: hostId })
    },
    options
  );
  const resolved =
    isRecord(data) && typeof data.host_id === "string" && data.host_id.trim()
      ? data.host_id.trim()
      : hostId;
  return { hostId: resolved };
}

export async function issueSiteModelSession(
  apiKey: string,
  input: SiteModelSessionInput,
  options: SiteAgentRequestOptions = {}
): Promise<SiteModelSessionToken> {
  const { publicModelId, workId, dwSessionId, excludeHostIds } =
    SiteModelSessionInputSchema.parse(input);
  const { data } = await requestSiteAgentJson(
    apiKey,
    `/models/${encodeURIComponent(publicModelId)}/agent-session`,
    {
      method: "POST",
      body: JSON.stringify({
        work_id: workId,
        dw_session_id: dwSessionId,
        exclude_host_ids: excludeHostIds
      })
    },
    options
  );
  const raw = isRecord(data) ? data : {};
  const parsed = SiteModelSessionTokenSchema.safeParse({
    hostId: raw.host_id,
    hostName: raw.host_name,
    wsUrl: raw.ws_url,
    token: raw.token,
    expiresAt: raw.expires_at,
    publicModelId: raw.public_model_id,
    upstreamModelId: raw.upstream_model_id,
    hasFallbackHosts: raw.has_fallback_hosts,
    routingReason: raw.routing_reason,
    maxTenantConcurrentRuns: raw.max_tenant_concurrent_runs,
    queueTimeoutSeconds: raw.queue_timeout_seconds
  });
  if (
    !parsed.success ||
    parsed.data.publicModelId !== publicModelId ||
    excludeHostIds?.includes(parsed.data.hostId) ||
    Date.parse(parsed.data.expiresAt) <= Date.now()
  ) {
    throw new OfficialAgentConfigError(
      "session_token_failed",
      siteAgentMessages[nativeLocale()].session_token_failed
    );
  }
  return parsed.data;
}

export async function issueSiteAgentSessionToken(
  apiKey: string,
  hostId: string,
  options: SiteAgentRequestOptions = {}
): Promise<OfficialAgentSessionToken> {
  const { data } = await requestSiteAgentJson(
    apiKey,
    `/hosts/${encodeURIComponent(hostId)}/session-token`,
    { method: "POST" },
    options
  );
  if (!isRecord(data)) {
    throw new OfficialAgentConfigError(
      "session_token_failed",
      "签发节点会话票据响应格式无效。"
    );
  }
  return OfficialAgentSessionTokenSchema.parse({
    hostId: typeof data.host_id === "string" ? data.host_id : hostId,
    hostName: typeof data.host_name === "string" ? data.host_name : hostId,
    wsUrl: typeof data.ws_url === "string" ? data.ws_url : "",
    token: typeof data.token === "string" ? data.token : "",
    expiresAt: typeof data.expires_at === "string" ? data.expires_at : "",
    maxTenantConcurrentRuns:
      typeof data.max_tenant_concurrent_runs === "number" &&
      data.max_tenant_concurrent_runs > 0
        ? data.max_tenant_concurrent_runs
        : 1,
    maxProjectsPerUser:
      typeof data.max_projects_per_user === "number" &&
      data.max_projects_per_user > 0
        ? data.max_projects_per_user
        : 5,
    queueTimeoutSeconds:
      typeof data.queue_timeout_seconds === "number" &&
      data.queue_timeout_seconds > 0
        ? data.queue_timeout_seconds
        : 300
  });
}

export async function listSiteAgentHostProjects(
  apiKey: string,
  hostId: string,
  options: SiteAgentRequestOptions = {}
): Promise<OfficialAgentHostProjectsResult> {
  const { data } = await requestSiteAgentJson(
    apiKey,
    `/hosts/${encodeURIComponent(hostId)}/projects`,
    { method: "GET" },
    options
  );
  if (!isRecord(data)) {
    throw new OfficialAgentConfigError(
      "host_proxy_failed",
      "获取节点云端项目列表响应格式无效。"
    );
  }
  const projects = Array.isArray(data.projects)
    ? data.projects.map((raw) => {
        const item = isRecord(raw) ? raw : {};
        return {
          workId: typeof item.work_id === "string" ? item.work_id : "",
          storageBytes:
            typeof item.storage_bytes === "number" && item.storage_bytes >= 0
              ? item.storage_bytes
              : 0,
          lastSyncedAt:
            typeof item.last_synced_at === "string" ? item.last_synced_at : "",
          lastRunAt:
            typeof item.last_run_at === "string" ? item.last_run_at : null,
          activeRun: item.active_run === true
        };
      })
    : [];
  return OfficialAgentHostProjectsResultSchema.parse({
    hostId: typeof data.host_id === "string" ? data.host_id : hostId,
    currentCount:
      typeof data.current_count === "number"
        ? data.current_count
        : projects.length,
    maxProjectsPerUser:
      typeof data.max_projects_per_user === "number" &&
      data.max_projects_per_user > 0
        ? data.max_projects_per_user
        : 5,
    projects
  });
}

export async function deleteSiteAgentHostProject(
  apiKey: string,
  hostId: string,
  workId: string,
  options: SiteAgentRequestOptions = {}
): Promise<OfficialAgentDeleteHostProjectResult> {
  const { data } = await requestSiteAgentJson(
    apiKey,
    `/hosts/${encodeURIComponent(hostId)}/projects/${encodeURIComponent(workId)}`,
    { method: "DELETE" },
    options
  );
  if (!isRecord(data)) {
    throw new OfficialAgentConfigError(
      "host_proxy_failed",
      "清理节点云端项目响应格式无效。"
    );
  }
  return OfficialAgentDeleteHostProjectResultSchema.parse({
    deleted: data.deleted !== false,
    workId: typeof data.work_id === "string" ? data.work_id : workId,
    currentCount:
      typeof data.current_count === "number" ? data.current_count : 0,
    maxProjectsPerUser:
      typeof data.max_projects_per_user === "number" &&
      data.max_projects_per_user > 0
        ? data.max_projects_per_user
        : 5
  });
}

function keyFingerprint(apiKey: string): string {
  return createHash("sha256").update(apiKey, "utf8").digest("hex");
}

export class OfficialAgentSessionTokenCache {
  private generation: string = randomUUID();
  private fingerprint: string | undefined;

  get credentialGeneration(): string {
    return this.generation;
  }

  bindCredential(apiKey: string): string {
    const fingerprint = keyFingerprint(apiKey);
    if (this.fingerprint && this.fingerprint !== fingerprint) this.invalidate();
    this.fingerprint = fingerprint;
    return this.generation;
  }

  private readonly entries = new Map<string, OfficialAgentSessionToken>();
  private readonly inFlight = new Map<
    string,
    Promise<OfficialAgentSessionToken>
  >();

  constructor(private readonly now: () => number = () => Date.now()) {}

  private isFresh(ticket: OfficialAgentSessionToken): boolean {
    const expiresMs = Date.parse(ticket.expiresAt);
    if (!Number.isFinite(expiresMs)) return false;
    return expiresMs - this.now() >= SESSION_TOKEN_REFRESH_MARGIN_MS;
  }

  async getOrIssue(
    apiKey: string,
    hostId: string,
    options: SiteAgentRequestOptions & {
      forceRefresh?: boolean | undefined;
    } = {}
  ): Promise<OfficialAgentSessionToken> {
    const generation = this.bindCredential(apiKey);
    if (!options.forceRefresh) {
      const cached = this.entries.get(hostId);
      if (cached && this.isFresh(cached)) return cached;
    }

    const pending = this.inFlight.get(hostId);
    if (pending) {
      return pending;
    }

    const request = issueSiteAgentSessionToken(apiKey, hostId, options)
      .then((ticket) => {
        if (
          generation === this.generation &&
          this.inFlight.get(hostId) === request
        )
          this.entries.set(hostId, ticket);
        return ticket;
      })
      .finally(() => {
        if (this.inFlight.get(hostId) === request) {
          this.inFlight.delete(hostId);
        }
      });

    this.inFlight.set(hostId, request);
    return request;
  }

  clearHostTickets(): void {
    this.inFlight.clear();
    this.entries.clear();
  }

  invalidate(): void {
    this.generation = randomUUID();
    this.fingerprint = undefined;
    this.clearHostTickets();
  }
}
