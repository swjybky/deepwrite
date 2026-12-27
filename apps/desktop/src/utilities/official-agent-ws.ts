import type {
  OfficialAgentCredentialScope,
  SiteModelSessionToken
} from "@deepwrite/contracts";
import { zstdCompressSync } from "node:zlib";
import WebSocket from "ws";
import {
  OfficialAgentPingResultSchema,
  OFFICIAL_AGENT_AUTH_TIMEOUT_MS,
  OFFICIAL_AGENT_PING_TIMEOUT_MS,
  OFFICIAL_AGENT_PROXY_RESOLVE_TIMEOUT_MS,
  OFFICIAL_AGENT_TOKEN_REFRESH_TIMEOUT_MS,
  type OfficialAgentPingResult
} from "@deepwrite/contracts";
import { record } from "./antigravity-permission";
import {
  openOfficialAgentSocket,
  redactOfficialAgentDiagnostic,
  OfficialAgentTransportError,
  type OfficialAgentProxyResolver
} from "./official-agent-ws-transport";

export const OFFICIAL_AGENT_PROTOCOL_VERSION = 1 as const;
const OFFICIAL_AGENT_CLIENT_VERSION = "1.10.0";
const DEFAULT_HEARTBEAT_INTERVAL_MS = 15_000;
const MAX_MISSED_HEARTBEATS = 3;
const INITIAL_RECONNECT_DELAY_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 15_000;
export const WS_TOKEN_REFRESH_MARGIN_MS = 120_000;

export type OfficialAgentCloudFrame =
  | {
      v: 1;
      ch: "ctrl";
      id?: string;
      op:
        | "auth"
        | "auth.ok"
        | "auth.error"
        | "ping"
        | "pong"
        | "catalog"
        | "catalog.ok"
        | "quota"
        | "quota.ok"
        | "error";
      payload: Record<string, unknown>;
    }
  | {
      v: 1;
      ch: "sync";
      id: string;
      op:
        | "plan"
        | "plan.result"
        | "putBlobs.ok"
        | "commit"
        | "commit.ok"
        | "ackWriteback"
        | "ackWriteback.ok"
        | "discardPaths"
        | "discardPaths.ok"
        | "error";
      payload: Record<string, unknown>;
    }
  | {
      v: 1;
      ch: "run";
      runId: string;
      seq?: number;
      op:
        | "start"
        | "queued"
        | "queue_updated"
        | "started"
        | "attach"
        | "attached"
        | "cancel"
        | "cancelled"
        | "notice"
        | "subagent"
        | "finished"
        | "error";
      payload: Record<string, unknown>;
    }
  | {
      v: 1;
      ch: "acp";
      runId: string;
      seq?: number;
      rpc: Record<string, unknown>;
    }
  | {
      v: 1;
      ch: "mcp";
      runId: string;
      callId: string;
      op: "call" | "result";
      payload: Record<string, unknown>;
    };

export interface OfficialAgentBlobPayload {
  sha256: string;
  data: Buffer;
}

export interface OfficialAgentAuthInfo {
  hostId?: string;
  tenantId: string;
  keyName: string;
  maxConcurrentRuns: number;
  maxTenantConcurrentRuns?: number;
  maxProjectsPerUser?: number;
  queueTimeoutSeconds?: number;
  heartbeatIntervalMs: number;
}

export interface OfficialAgentRefreshedTicket {
  wsUrl?: string;
  token: string;
  expiresAt: string;
}

export type OfficialAgentTokenRefresher = (
  hostId: string
) => Promise<OfficialAgentRefreshedTicket>;

export interface OfficialAgentWsClientOptions {
  scope?: OfficialAgentCredentialScope;
  siteModel?:
    | Pick<SiteModelSessionToken, "publicModelId" | "upstreamModelId">
    | undefined;
  siteRunId?: string | undefined;
  hostId: string;
  wsUrl: string;
  token: string;
  tokenExpiresAt: string;
  refreshToken?: OfficialAgentTokenRefresher | undefined;
  resolveProxy?: OfficialAgentProxyResolver | undefined;
  now?: (() => number) | undefined;
}

export type OfficialAgentRunFrame = Extract<
  OfficialAgentCloudFrame,
  { ch: "run" | "acp" | "mcp" }
>;

export type OfficialAgentRunFrameHandler = (
  frame: OfficialAgentRunFrame
) => void;

export class OfficialAgentAuthError extends Error {
  readonly code: string;

  constructor(message: string, code = "auth_error") {
    super(message);
    this.name = "OfficialAgentAuthError";
    this.code = code;
  }
}

export class OfficialAgentProtocolError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown> | undefined;

  constructor(
    message: string,
    code = "protocol_error",
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "OfficialAgentProtocolError";
    this.code = code;
    this.details = details;
  }
}

interface PendingRequest {
  channel: "ctrl" | "sync" | "blob";
  expectsPong?: boolean;
  resolve(payload: Record<string, unknown>): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

interface RunSubscription {
  handler: OfficialAgentRunFrameHandler;
  cancelRequested: boolean;
  reattached?: boolean;
  lastSeq: number;
  pendingCancelWorkId?: string;
  cancelRetry?: NodeJS.Timeout;
}

/**
 * Encodes a binary blob batch frame using the exact wire layout expected by the
 * gateway's `decodeBlobBatchFrame`:
 * `[4B uint32 BE headerLen][UTF-8 JSON header][zstd payload]`.
 */
export function encodeOfficialAgentBlobBatchFrame(
  id: string,
  blobs: readonly OfficialAgentBlobPayload[],
  encoding: "zstd" | "identity" = "zstd"
): Buffer {
  const header = {
    v: OFFICIAL_AGENT_PROTOCOL_VERSION,
    ch: "sync",
    id,
    op: "putBlobs",
    encoding,
    entries: blobs.map((blob) => ({
      sha256: blob.sha256,
      byteLength: blob.data.byteLength
    }))
  };
  const headerBytes = Buffer.from(JSON.stringify(header), "utf8");
  const lenPrefix = Buffer.allocUnsafe(4);
  lenPrefix.writeUInt32BE(headerBytes.byteLength, 0);
  const rawBody = Buffer.concat(blobs.map((blob) => blob.data));
  const payload =
    encoding === "zstd" ? Buffer.from(zstdCompressSync(rawBody)) : rawBody;
  return Buffer.concat([lenPrefix, headerBytes, payload]);
}

function parseIncomingFrame(raw: string): OfficialAgentCloudFrame | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const obj = record(parsed);
  if (obj.v !== OFFICIAL_AGENT_PROTOCOL_VERSION) return null;
  const ch = obj.ch;
  if (ch === "ctrl" && typeof obj.op === "string") {
    return {
      v: 1,
      ch: "ctrl",
      ...(typeof obj.id === "string" ? { id: obj.id } : {}),
      op: obj.op as Extract<OfficialAgentCloudFrame, { ch: "ctrl" }>["op"],
      payload: record(obj.payload)
    };
  }
  if (
    ch === "sync" &&
    typeof obj.id === "string" &&
    typeof obj.op === "string"
  ) {
    return {
      v: 1,
      ch: "sync",
      id: obj.id,
      op: obj.op as Extract<OfficialAgentCloudFrame, { ch: "sync" }>["op"],
      payload: record(obj.payload)
    };
  }
  if (
    ch === "run" &&
    typeof obj.runId === "string" &&
    typeof obj.op === "string"
  ) {
    return {
      v: 1,
      ch: "run",
      runId: obj.runId,
      ...(typeof obj.seq === "number" ? { seq: obj.seq } : {}),
      op: obj.op as Extract<OfficialAgentCloudFrame, { ch: "run" }>["op"],
      payload: record(obj.payload)
    };
  }
  if (ch === "acp" && typeof obj.runId === "string") {
    return {
      v: 1,
      ch: "acp",
      runId: obj.runId,
      ...(typeof obj.seq === "number" ? { seq: obj.seq } : {}),
      rpc: record(obj.rpc)
    };
  }
  if (
    ch === "mcp" &&
    typeof obj.runId === "string" &&
    typeof obj.callId === "string" &&
    (obj.op === "call" || obj.op === "result")
  ) {
    return {
      v: 1,
      ch: "mcp",
      runId: obj.runId,
      callId: obj.callId,
      op: obj.op,
      payload: record(obj.payload)
    };
  }
  return null;
}

export function positiveInt(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value > 0
    ? value
    : undefined;
}

export class OfficialAgentWsClient {
  readonly hostId: string;
  readonly scope: OfficialAgentCredentialScope | undefined;
  readonly billingMode: "site_cny" | "agent_wallet";
  private wsUrlValue: string;
  private tokenValue: string;
  private tokenExpiresAtValue: string;
  private refreshTokenFn?: OfficialAgentTokenRefresher | undefined;
  private resolveProxyFn?: OfficialAgentProxyResolver | undefined;
  private readonly now: () => number;
  private connectionProxyKey: string | undefined;
  private connectionRoutes: string[] = [];
  private connectionToken = "";
  private connectionAbort: AbortController | null = null;

  private ws: WebSocket | null = null;
  private authenticated = false;
  private closed = false;
  private authFailed = false;
  private everAuthenticated = false;
  private authInfo: OfficialAgentAuthInfo | null = null;
  private connectPromise: Promise<OfficialAgentAuthInfo> | null = null;
  private nextId = 0;
  private pending = new Map<string, PendingRequest>();
  private runs = new Map<string, RunSubscription>();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private heartbeatInFlight = false;
  private missedHeartbeats = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectDelayMs = INITIAL_RECONNECT_DELAY_MS;

  constructor(options: OfficialAgentWsClientOptions) {
    this.hostId = options.hostId;
    this.scope = options.scope;
    this.billingMode = options.siteModel ? "site_cny" : "agent_wallet";
    this.wsUrlValue = options.wsUrl;
    this.tokenValue = options.token;
    this.tokenExpiresAtValue = options.tokenExpiresAt;
    this.refreshTokenFn = options.refreshToken;
    this.resolveProxyFn = options.resolveProxy;
    this.now = options.now ?? (() => Date.now());
  }

  get wsUrl(): string {
    return this.wsUrlValue;
  }

  get token(): string {
    return this.tokenValue;
  }

  get tokenExpiresAt(): string {
    return this.tokenExpiresAtValue;
  }

  updateCredentials(
    next: Partial<
      Pick<
        OfficialAgentWsClientOptions,
        "wsUrl" | "token" | "tokenExpiresAt" | "refreshToken" | "resolveProxy"
      >
    >
  ): void {
    if (next.wsUrl) this.wsUrlValue = next.wsUrl;
    if (next.token) this.tokenValue = next.token;
    if (next.tokenExpiresAt) this.tokenExpiresAtValue = next.tokenExpiresAt;
    if (next.refreshToken) this.refreshTokenFn = next.refreshToken;
    if (next.resolveProxy) this.resolveProxyFn = next.resolveProxy;
  }

  isClosed(): boolean {
    return this.closed;
  }

  private tokenNeedsRefresh(): boolean {
    const expiresMs = Date.parse(this.tokenExpiresAtValue);
    if (!Number.isFinite(expiresMs)) return true;
    return expiresMs - this.now() < WS_TOKEN_REFRESH_MARGIN_MS;
  }

  private diagnostic(message: string): string {
    return redactOfficialAgentDiagnostic(message, [
      this.tokenValue,
      this.connectionToken,
      this.wsUrlValue,
      ...this.connectionRoutes.filter((route) => route !== "DIRECT")
    ]);
  }

  private async withPhaseTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    code: string,
    message: string
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const signal = this.connectionAbort?.signal;
    let onAbort: (() => void) | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new OfficialAgentProtocolError(message, code)),
            timeoutMs
          );
          onAbort = () =>
            reject(
              new OfficialAgentProtocolError("Connection cancelled.", "closed")
            );
          signal?.addEventListener("abort", onAbort, { once: true });
          if (signal?.aborted) onAbort();
        })
      ]);
    } finally {
      clearTimeout(timer);
      if (onAbort) signal?.removeEventListener("abort", onAbort);
    }
  }

  private async renewToken(): Promise<boolean> {
    if (!this.refreshTokenFn) return false;
    let renewed;
    try {
      renewed = await this.withPhaseTimeout(
        this.refreshTokenFn(this.hostId),
        OFFICIAL_AGENT_TOKEN_REFRESH_TIMEOUT_MS,
        "token_refresh_failed",
        "Official Agent ticket refresh timed out."
      );
    } catch (error) {
      throw new OfficialAgentProtocolError(
        this.diagnostic(error instanceof Error ? error.message : String(error)),
        error instanceof OfficialAgentProtocolError
          ? error.code
          : "token_refresh_failed"
      );
    }
    if (!renewed.token)
      throw new OfficialAgentProtocolError(
        "Ticket refresh returned no token.",
        "token_refresh_failed"
      );
    this.tokenValue = renewed.token;
    this.tokenExpiresAtValue = renewed.expiresAt;
    if (renewed.wsUrl) {
      this.wsUrlValue = renewed.wsUrl;
    }
    return true;
  }

  private async resolveRoutes(): Promise<string[]> {
    if (!this.resolveProxyFn) return ["DIRECT"];
    try {
      const routes = await this.withPhaseTimeout(
        this.resolveProxyFn(this.wsUrlValue),
        OFFICIAL_AGENT_PROXY_RESOLVE_TIMEOUT_MS,
        "proxy_resolution_failed",
        "Proxy resolution timed out."
      );
      if (!routes.length) throw new Error("No permitted proxy route.");
      return routes;
    } catch (error) {
      throw new OfficialAgentTransportError(
        error instanceof OfficialAgentProtocolError && error.code === "closed"
          ? "closed"
          : "proxy_resolution_failed",
        this.diagnostic(error instanceof Error ? error.message : String(error))
      );
    }
  }

  async ensureConnected(): Promise<OfficialAgentAuthInfo> {
    if (this.closed) {
      throw new OfficialAgentProtocolError(
        "Official Agent WebSocket client is closed.",
        "closed"
      );
    }
    if (this.connectPromise) return this.connectPromise;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.authFailed = false;
    this.connectionAbort = new AbortController();
    this.connectPromise = this.connectWithTokenRenewal()
      .catch((error: unknown) => {
        if (
          error instanceof OfficialAgentAuthError ||
          (this.billingMode === "site_cny" &&
            error instanceof OfficialAgentProtocolError &&
            [
              "identity_changed",
              "site_insufficient_balance",
              "invalid_api_key",
              "model_not_found",
              "model_not_agent_host",
              "model_pricing_unavailable"
            ].includes(error.code))
        ) {
          this.authFailed = true;
          this.notifyRunsOfFatalError(error.code, error.message);
        }
        if (
          !this.authenticated &&
          this.everAuthenticated &&
          !this.closed &&
          !this.authFailed
        ) {
          this.scheduleReconnect();
        }
        throw error;
      })
      .finally(() => {
        this.connectionAbort = null;
        this.connectPromise = null;
      });
    return this.connectPromise;
  }

  private async connectWithTokenRenewal(): Promise<OfficialAgentAuthInfo> {
    let routes: string[] | undefined;
    let resolvedUrl: string | undefined;
    if (
      this.ws?.readyState === WebSocket.OPEN &&
      this.authenticated &&
      this.authInfo
    ) {
      resolvedUrl = this.wsUrlValue;
      try {
        routes = await this.resolveRoutes();
      } catch (error) {
        this.disconnectCurrentSocket(
          "Proxy configuration could not be resolved."
        );
        throw error;
      }
      if (
        this.ws?.readyState === WebSocket.OPEN &&
        this.authenticated &&
        this.connectionProxyKey === JSON.stringify([resolvedUrl, routes])
      ) {
        return this.authInfo;
      }
      // Keep run subscriptions so the new authenticated socket can reattach.
      this.disconnectCurrentSocket("Proxy configuration changed.");
    }

    let refreshAttempted = false;
    let refreshFailure: unknown;
    if (this.tokenNeedsRefresh() && this.refreshTokenFn) {
      refreshAttempted = true;
      try {
        await this.renewToken();
      } catch (error) {
        // The gateway may still accept the current ticket. Keep the refresh
        // failure if the gateway confirms the ticket is expired.
        refreshFailure = error;
      }
    }
    if (this.closed)
      throw new OfficialAgentProtocolError("Connection cancelled.", "closed");
    if (!routes || resolvedUrl !== this.wsUrlValue)
      routes = await this.resolveRoutes();

    try {
      return await this.openAndAuthenticate(routes);
    } catch (error) {
      if (
        error instanceof OfficialAgentAuthError &&
        error.code === "token_expired" &&
        refreshFailure
      ) {
        throw refreshFailure;
      }
      if (
        error instanceof OfficialAgentAuthError &&
        error.code === "token_expired" &&
        this.refreshTokenFn &&
        !refreshAttempted &&
        !this.closed
      ) {
        this.authFailed = false;
        await this.renewToken();
        return this.openAndAuthenticate(await this.resolveRoutes());
      }
      throw error;
    }
  }

  private disconnectCurrentSocket(reason: string): void {
    this.stopHeartbeat();
    const ws = this.ws;
    this.ws = null;
    this.authenticated = false;
    this.rejectPendingRequests(
      new OfficialAgentProtocolError(reason, "disconnected")
    );
    ws?.terminate();
  }

  private async openAndAuthenticate(
    routes: string[]
  ): Promise<OfficialAgentAuthInfo> {
    const signal = this.connectionAbort!.signal;
    if (this.closed) {
      throw new OfficialAgentProtocolError("Connection cancelled.", "closed");
    }

    this.disconnectCurrentSocket("Connection replaced.");
    this.connectionRoutes = routes;
    this.connectionToken = this.tokenValue;
    const ws = await openOfficialAgentSocket(this.wsUrlValue, routes, signal, [
      this.tokenValue,
      this.wsUrlValue
    ]);
    if (this.closed || signal.aborted) {
      ws.terminate();
      throw new OfficialAgentProtocolError("Connection cancelled.", "closed");
    }
    this.connectionProxyKey = JSON.stringify([this.wsUrlValue, routes]);
    return new Promise<OfficialAgentAuthInfo>((resolve, reject) => {
      this.ws = ws;
      this.authenticated = false;
      const authReqId = this.allocateId("auth");
      let settled = false;

      const finishReject = (error: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(authTimer);
        signal.removeEventListener("abort", onAbort);
        if (this.ws === ws) {
          this.ws = null;
          this.authenticated = false;
        }
        ws.terminate();
        reject(error);
      };

      const finishResolve = (info: OfficialAgentAuthInfo) => {
        if (settled) return;
        const previous = this.authInfo;
        if (
          (this.scope &&
            (info.tenantId !== this.scope.tenantId ||
              (info.hostId && info.hostId !== this.hostId))) ||
          (this.runs.size &&
            previous &&
            (!info.tenantId ||
              info.tenantId !== previous.tenantId ||
              (info.hostId ?? this.hostId) !==
                (previous.hostId ?? this.hostId)))
        ) {
          const error = new OfficialAgentAuthError(
            "The gateway returned a different session identity.",
            "identity_changed"
          );
          finishReject(error);
          return;
        }
        settled = true;
        clearTimeout(authTimer);
        signal.removeEventListener("abort", onAbort);
        this.authenticated = true;
        this.everAuthenticated = true;
        this.authInfo = info;
        this.reconnectDelayMs = INITIAL_RECONNECT_DELAY_MS;
        this.missedHeartbeats = 0;
        this.startHeartbeat(info.heartbeatIntervalMs);
        this.reattachActiveRuns();
        resolve(info);
      };

      const onAbort = () =>
        finishReject(
          new OfficialAgentProtocolError("Connection cancelled.", "closed")
        );
      const authTimer = setTimeout(() => {
        finishReject(
          new OfficialAgentProtocolError(
            "Official Agent authentication timed out.",
            "auth_timeout"
          )
        );
      }, OFFICIAL_AGENT_AUTH_TIMEOUT_MS);

      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) {
        onAbort();
        return;
      }

      ws.addEventListener("message", (event) => {
        if (this.ws !== ws) return;
        if (typeof event.data !== "string") return;
        const frame = parseIncomingFrame(event.data);
        if (!frame) return;

        if (!settled) {
          if (
            frame.ch === "ctrl" &&
            frame.op === "auth.ok" &&
            (!frame.id || frame.id === authReqId)
          ) {
            const heartbeatIntervalMs =
              typeof frame.payload.heartbeatIntervalMs === "number" &&
              Number.isFinite(frame.payload.heartbeatIntervalMs) &&
              frame.payload.heartbeatIntervalMs > 0
                ? Math.floor(frame.payload.heartbeatIntervalMs)
                : DEFAULT_HEARTBEAT_INTERVAL_MS;
            const maxTenantConcurrentRuns = positiveInt(
              frame.payload.maxTenantConcurrentRuns
            );
            const maxProjectsPerUser = positiveInt(
              frame.payload.maxProjectsPerUser
            );
            const queueTimeoutSeconds = positiveInt(
              frame.payload.queueTimeoutSeconds
            );
            const info: OfficialAgentAuthInfo = {
              ...(typeof frame.payload.hostId === "string" &&
              frame.payload.hostId
                ? { hostId: frame.payload.hostId }
                : {}),
              tenantId:
                typeof frame.payload.tenantId === "string"
                  ? frame.payload.tenantId
                  : "",
              keyName:
                typeof frame.payload.keyName === "string"
                  ? frame.payload.keyName
                  : "",
              maxConcurrentRuns:
                positiveInt(frame.payload.maxConcurrentRuns) ??
                maxTenantConcurrentRuns ??
                1,
              ...(maxTenantConcurrentRuns !== undefined
                ? { maxTenantConcurrentRuns }
                : {}),
              ...(maxProjectsPerUser !== undefined
                ? { maxProjectsPerUser }
                : {}),
              ...(queueTimeoutSeconds !== undefined
                ? { queueTimeoutSeconds }
                : {}),
              heartbeatIntervalMs
            };
            finishResolve(info);
            return;
          }
          if (
            frame.ch === "ctrl" &&
            frame.op === "auth.error" &&
            (!frame.id || frame.id === authReqId)
          ) {
            const code =
              typeof frame.payload.code === "string" && frame.payload.code
                ? frame.payload.code
                : "auth_error";
            if (code !== "token_expired") {
              this.authFailed = true;
            }
            const message =
              typeof frame.payload.message === "string" && frame.payload.message
                ? frame.payload.message
                : "Official Agent authentication failed.";
            finishReject(
              new OfficialAgentAuthError(
                this.diagnostic(message),
                /^[a-z][a-z0-9_]{0,63}$/u.test(code) &&
                  this.diagnostic(code) === code
                  ? code
                  : "auth_error"
              )
            );
            return;
          }
        }

        this.dispatchFrame(frame);
      });

      let socketError: string | undefined;
      ws.addEventListener("error", (event) => {
        const detail = this.diagnostic(
          event.message || "WebSocket connection failed."
        );
        socketError = detail;
        if (!settled) {
          finishReject(new OfficialAgentProtocolError(detail, "auth_error"));
        }
      });

      ws.addEventListener("close", (event) => {
        const current = this.ws === ws;
        if (current) {
          this.ws = null;
          this.authenticated = false;
          this.stopHeartbeat();
        }
        const detail = this.diagnostic(
          socketError ||
            event.reason ||
            `WebSocket closed (code ${event.code}).`
        );
        if (!settled) {
          finishReject(new OfficialAgentProtocolError(detail, "auth_error"));
          return;
        }
        // A late close from a replaced connection must not reject requests on
        // the new socket or schedule an unnecessary reconnect.
        if (!current) return;
        this.rejectPendingRequests(
          new OfficialAgentProtocolError(detail, "disconnected")
        );
        if (!this.closed && !this.authFailed && this.everAuthenticated) {
          this.scheduleReconnect();
        }
      });

      if (ws.readyState !== WebSocket.OPEN) {
        finishReject(
          new OfficialAgentProtocolError(
            "WebSocket closed before authentication.",
            "auth_error"
          )
        );
        return;
      }
      const authFrame: OfficialAgentCloudFrame = {
        v: OFFICIAL_AGENT_PROTOCOL_VERSION,
        ch: "ctrl",
        id: authReqId,
        op: "auth",
        payload: {
          token: this.connectionToken,
          clientVersion: OFFICIAL_AGENT_CLIENT_VERSION,
          protocolVersion: OFFICIAL_AGENT_PROTOCOL_VERSION
        }
      };
      try {
        ws.send(JSON.stringify(authFrame));
      } catch (error) {
        finishReject(
          new OfficialAgentProtocolError(
            this.diagnostic(
              error instanceof Error ? error.message : String(error)
            ),
            "auth_error"
          )
        );
      }
    });
  }

  private allocateId(prefix: string): string {
    return `${prefix}_${++this.nextId}`;
  }

  private startHeartbeat(intervalMs: number): void {
    this.stopHeartbeat();
    const effectiveInterval = Math.max(25, intervalMs);
    const pingTimeoutMs =
      effectiveInterval >= 1_000
        ? OFFICIAL_AGENT_PING_TIMEOUT_MS
        : Math.max(25, effectiveInterval);
    const heartbeatSocket = this.ws;

    this.heartbeatTimer = setInterval(() => {
      if (
        this.closed ||
        !this.ws ||
        this.ws.readyState !== WebSocket.OPEN ||
        !this.authenticated ||
        this.heartbeatInFlight
      ) {
        return;
      }
      this.heartbeatInFlight = true;
      void this.ensureConnected()
        .then(async () => {
          if (this.ws !== heartbeatSocket) return;
          await this.sendControlPing(pingTimeoutMs);
          if (this.ws !== heartbeatSocket) return;
          this.missedHeartbeats = 0;
        })
        .catch(() => {
          if (this.closed || !this.authenticated || this.ws !== heartbeatSocket)
            return;
          this.missedHeartbeats += 1;
          if (this.missedHeartbeats >= MAX_MISSED_HEARTBEATS) {
            this.missedHeartbeats = 0;
            this.forceReconnect();
          }
        })
        .finally(() => {
          if (this.ws === heartbeatSocket) this.heartbeatInFlight = false;
        });
    }, effectiveInterval);
    this.heartbeatTimer.unref?.();
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.heartbeatInFlight = false;
  }

  private sendControlPing(timeoutMs: number): Promise<Record<string, unknown>> {
    const id = this.allocateId("ping");
    return this.sendTrackedRequest(
      "ctrl",
      id,
      {
        v: OFFICIAL_AGENT_PROTOCOL_VERSION,
        ch: "ctrl",
        id,
        op: "ping",
        payload: { ts: Date.now() }
      },
      timeoutMs
    );
  }

  private forceReconnect(): void {
    this.stopHeartbeat();
    const ws = this.ws;
    ws?.terminate();
  }

  private scheduleReconnect(): void {
    if (this.closed || this.authFailed || this.reconnectTimer) return;
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(
      MAX_RECONNECT_DELAY_MS,
      this.reconnectDelayMs * 2
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closed || this.authFailed) return;
      void this.ensureConnected().catch((error: unknown) => {
        if (error instanceof OfficialAgentAuthError) return;
        if (!this.closed && !this.authFailed) {
          this.scheduleReconnect();
        }
      });
    }, delay);
    if (this.runs.size === 0) {
      this.reconnectTimer.unref?.();
    }
  }

  // An attach response (or a reconnect authentication failure) is never
  // proof that the original run.start was rejected.
  isInitialRunConnection(runId: string): boolean {
    const entry = this.runs.get(runId);
    return this.authenticated && !!entry && !entry.reattached;
  }

  private reattachActiveRuns(): void {
    for (const [runId, entry] of this.runs.entries()) {
      entry.reattached = true;
      this.sendFrame({
        v: OFFICIAL_AGENT_PROTOCOL_VERSION,
        ch: "run",
        runId,
        op: "attach",
        payload: { lastSeq: entry.lastSeq }
      });
      if (entry.cancelRequested) this.sendRunCancel(runId);
    }
  }

  private notifyRunsOfFatalError(code: string, message: string): void {
    for (const [runId, entry] of [...this.runs.entries()]) {
      entry.handler({
        v: OFFICIAL_AGENT_PROTOCOL_VERSION,
        ch: "run",
        runId,
        op: "error",
        payload: { code, message }
      });
    }
  }

  private dispatchFrame(frame: OfficialAgentCloudFrame): void {
    if (frame.ch === "ctrl") {
      if (frame.id) {
        const pending = this.pending.get(frame.id);
        if (pending) {
          clearTimeout(pending.timer);
          this.pending.delete(frame.id);
          if (frame.op === "error" || frame.op === "auth.error") {
            const code =
              typeof frame.payload.code === "string" && frame.payload.code
                ? frame.payload.code
                : frame.op;
            const message =
              typeof frame.payload.message === "string" && frame.payload.message
                ? frame.payload.message
                : `Gateway control error (${frame.op}).`;
            pending.reject(
              frame.op === "auth.error"
                ? new OfficialAgentAuthError(
                    this.diagnostic(message),
                    this.diagnostic(code)
                  )
                : new OfficialAgentProtocolError(
                    this.diagnostic(message),
                    pending.expectsPong ? "ping_error" : this.diagnostic(code)
                  )
            );
          } else if (pending.expectsPong && frame.op !== "pong") {
            pending.reject(
              new OfficialAgentProtocolError(
                "Gateway returned an unexpected Ping response.",
                "ping_error"
              )
            );
          } else {
            pending.resolve(frame.payload);
          }
        }
        return;
      }
      if (frame.op === "error") {
        // The gateway reports binary putBlobs failures via an untagged ctrl.error.
        const message =
          typeof frame.payload.message === "string" && frame.payload.message
            ? frame.payload.message
            : "Gateway protocol error.";
        for (const [id, pending] of [...this.pending.entries()]) {
          if (pending.channel === "blob") {
            clearTimeout(pending.timer);
            this.pending.delete(id);
            pending.reject(
              new OfficialAgentProtocolError(message, "blob_error")
            );
          }
        }
      }
      return;
    }

    if (frame.ch === "sync") {
      const pending = this.pending.get(frame.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(frame.id);
      if (frame.op === "error") {
        const code =
          typeof frame.payload.code === "string" && frame.payload.code
            ? frame.payload.code
            : "sync_error";
        const message =
          typeof frame.payload.message === "string" && frame.payload.message
            ? frame.payload.message
            : "Gateway sync error.";
        const details: Record<string, unknown> = {};
        if (typeof frame.payload.currentCount === "number") {
          details.currentCount = frame.payload.currentCount;
        }
        if (typeof frame.payload.maxProjectsPerUser === "number") {
          details.maxProjectsPerUser = frame.payload.maxProjectsPerUser;
        }
        pending.reject(
          new OfficialAgentProtocolError(
            message,
            code,
            Object.keys(details).length > 0 ? details : undefined
          )
        );
      } else {
        pending.resolve(frame.payload);
      }
      return;
    }

    const subscription = this.runs.get(frame.runId);
    if (!subscription) return;
    if (
      (frame.ch === "run" || frame.ch === "acp") &&
      typeof frame.seq === "number"
    ) {
      if (frame.seq <= subscription.lastSeq) return;
      subscription.lastSeq = frame.seq;
    }
    subscription.handler(frame);
  }

  private rejectPendingRequests(error: Error): void {
    for (const [id, pending] of [...this.pending.entries()]) {
      clearTimeout(pending.timer);
      this.pending.delete(id);
      pending.reject(error);
    }
  }

  private sendTrackedRequest(
    channel: "ctrl" | "sync",
    id: string,
    frame: OfficialAgentCloudFrame,
    timeoutMs: number
  ): Promise<Record<string, unknown>> {
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      if (
        !this.ws ||
        this.ws.readyState !== WebSocket.OPEN ||
        !this.authenticated
      ) {
        reject(
          new OfficialAgentProtocolError(
            "Official Agent WebSocket is not connected.",
            "not_connected"
          )
        );
        return;
      }
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new OfficialAgentProtocolError(
            frame.ch === "ctrl" && frame.op === "ping"
              ? "Official Agent Ping timed out."
              : `Official Agent ${channel} request timed out.`,
            frame.ch === "ctrl" && frame.op === "ping"
              ? "ping_timeout"
              : "timeout"
          )
        );
      }, timeoutMs);
      this.pending.set(id, {
        channel,
        resolve,
        reject,
        timer,
        expectsPong: frame.ch === "ctrl" && frame.op === "ping"
      });
      try {
        this.ws.send(JSON.stringify(frame));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(
          new OfficialAgentProtocolError(
            this.diagnostic(
              error instanceof Error ? error.message : String(error)
            ),
            "network_error"
          )
        );
      }
    });
  }

  async testPing(): Promise<{
    auth: OfficialAgentAuthInfo;
    latencyMs: number;
  }> {
    const auth = await this.ensureConnected();
    const startedAt = performance.now();
    await this.sendControlPing(OFFICIAL_AGENT_PING_TIMEOUT_MS);
    return {
      auth,
      latencyMs: Math.max(0, Math.round(performance.now() - startedAt))
    };
  }

  async requestSync(
    op: "plan" | "commit" | "ackWriteback" | "discardPaths",
    payload: Record<string, unknown>,
    timeoutMs = 30_000
  ): Promise<Record<string, unknown>> {
    await this.ensureConnected();
    const id = this.allocateId("sync");
    return this.sendTrackedRequest(
      "sync",
      id,
      {
        v: OFFICIAL_AGENT_PROTOCOL_VERSION,
        ch: "sync",
        id,
        op,
        payload
      },
      timeoutMs
    );
  }

  async sendBlobBatch(
    id: string,
    blobs: readonly OfficialAgentBlobPayload[],
    timeoutMs = 60_000
  ): Promise<Record<string, unknown>> {
    await this.ensureConnected();
    const frame = encodeOfficialAgentBlobBatchFrame(id, blobs, "zstd");
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      if (
        !this.ws ||
        this.ws.readyState !== WebSocket.OPEN ||
        !this.authenticated
      ) {
        reject(
          new OfficialAgentProtocolError(
            "Official Agent WebSocket is not connected.",
            "not_connected"
          )
        );
        return;
      }
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new OfficialAgentProtocolError(
            "Official Agent blob batch upload timed out.",
            "timeout"
          )
        );
      }, timeoutMs);
      this.pending.set(id, { channel: "blob", resolve, reject, timer });
      try {
        this.ws.send(new Uint8Array(frame));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(
          error instanceof Error
            ? error
            : new OfficialAgentProtocolError("Failed to send blob batch frame.")
        );
      }
    });
  }

  registerRun(
    runId: string,
    handler: OfficialAgentRunFrameHandler
  ): () => void {
    if (this.runs.has(runId))
      throw new OfficialAgentProtocolError(
        "Run is already registered.",
        "run_conflict"
      );
    this.runs.set(runId, { handler, lastSeq: 0, cancelRequested: false });
    return () => {
      this.unregisterRun(runId);
    };
  }

  cancelRun(runId: string): void {
    const entry = this.runs.get(runId);
    if (!entry || entry.cancelRequested) return;
    // A successful send can still be lost before the gateway commits it.
    entry.cancelRequested = true;
    this.sendRunCancel(runId);
  }

  /** Keep cancelling after the local turn stops waiting for the gateway. */
  detachCancellingRun(runId: string, workId: string): boolean {
    const entry = this.runs.get(runId);
    if (!entry?.cancelRequested) return false;
    entry.pendingCancelWorkId = workId;
    entry.handler = (frame) => {
      if (
        frame.ch === "run" &&
        (frame.op === "cancelled" || frame.op === "finished")
      ) {
        this.unregisterRun(runId);
        if (this.billingMode === "site_cny") this.close();
      }
    };
    entry.cancelRetry ??= setInterval(() => this.sendRunCancel(runId), 5_000);
    entry.cancelRetry.unref?.();
    return true;
  }

  hasPendingCancellationForWork(workId: string): boolean {
    return [...this.runs.values()].some(
      (entry) => entry.pendingCancelWorkId === workId
    );
  }

  private sendRunCancel(runId: string): void {
    const sent = this.sendFrame({
      v: OFFICIAL_AGENT_PROTOCOL_VERSION,
      ch: "run",
      runId,
      op: "cancel",
      payload: {}
    });
    if (!sent && this.authenticated) this.forceReconnect();
  }

  unregisterRun(runId: string): void {
    const entry = this.runs.get(runId);
    if (entry?.cancelRetry) clearInterval(entry.cancelRetry);
    this.runs.delete(runId);
  }

  sendFrame(frame: OfficialAgentCloudFrame): boolean {
    if (
      !this.ws ||
      this.ws.readyState !== WebSocket.OPEN ||
      !this.authenticated
    ) {
      return false;
    }
    try {
      this.ws.send(JSON.stringify(frame));
      return true;
    } catch {
      return false;
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const [key, client] of clients)
      if (client === this) clients.delete(key);
    this.connectionAbort?.abort();
    this.authenticated = false;
    this.stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.rejectPendingRequests(
      new OfficialAgentProtocolError(
        "Official Agent WebSocket client closed.",
        "closed"
      )
    );
    this.notifyRunsOfFatalError("disconnected", "Connection closed.");
    for (const runId of this.runs.keys()) this.unregisterRun(runId);
    const ws = this.ws;
    this.ws = null;
    ws?.close(1000, "Client shutdown");
  }
}

const clients = new Map<string, OfficialAgentWsClient>();

export function hasPendingOfficialAgentCancellation(workId: string): boolean {
  return [...clients.values()].some((client) =>
    client.hasPendingCancellationForWork(workId)
  );
}

export function getOfficialAgentClient(
  options: OfficialAgentWsClientOptions
): OfficialAgentWsClient {
  const key = JSON.stringify([
    options.scope?.credentialGeneration,
    options.scope?.tenantId,
    options.hostId,
    options.wsUrl,
    options.siteModel ? "site_cny" : "agent_wallet",
    options.siteModel?.publicModelId,
    options.siteModel?.upstreamModelId,
    // Site tickets and their renewal callbacks are scoped to an accepted run.
    options.siteRunId
  ]);
  for (const client of clients.values()) {
    if (
      client.scope?.credentialGeneration !==
        options.scope?.credentialGeneration ||
      client.scope?.tenantId !== options.scope?.tenantId
    )
      client.close();
  }
  const existing = clients.get(key);
  if (existing) {
    existing.updateCredentials({
      token: options.token,
      tokenExpiresAt: options.tokenExpiresAt,
      refreshToken: options.refreshToken,
      resolveProxy: options.resolveProxy
    });
    return existing;
  }
  const client = new OfficialAgentWsClient(options);
  clients.set(key, client);
  return client;
}

export async function closeOfficialAgentConnections(
  walletOnly = false
): Promise<void> {
  for (const client of clients.values()) {
    if (!walletOnly || client.billingMode === "agent_wallet") client.close();
  }
}

export async function pingOfficialAgent(
  options: OfficialAgentWsClientOptions
): Promise<OfficialAgentPingResult> {
  const client = getOfficialAgentClient(options);
  const { auth, latencyMs } = await client.testPing();

  return OfficialAgentPingResultSchema.parse({
    ok: true,
    latencyMs,
    ...(auth.hostId ? { hostId: auth.hostId } : { hostId: options.hostId }),
    ...(auth.tenantId ? { tenantId: auth.tenantId } : {}),
    ...(auth.keyName ? { keyName: auth.keyName } : {}),
    ...(auth.maxTenantConcurrentRuns
      ? { maxTenantConcurrentRuns: auth.maxTenantConcurrentRuns }
      : auth.maxConcurrentRuns > 0
        ? { maxTenantConcurrentRuns: auth.maxConcurrentRuns }
        : {}),
    ...(auth.maxProjectsPerUser
      ? { maxProjectsPerUser: auth.maxProjectsPerUser }
      : {}),
    ...(auth.queueTimeoutSeconds
      ? { queueTimeoutSeconds: auth.queueTimeoutSeconds }
      : {})
  });
}
