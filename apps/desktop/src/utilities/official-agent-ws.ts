import type { OfficialAgentCredentialScope } from "@deepwrite/contracts";
import { zstdCompressSync } from "node:zlib";
import {
  OfficialAgentPingResultSchema,
  type OfficialAgentPingResult
} from "@deepwrite/contracts";
import { record } from "./antigravity-permission";

export const OFFICIAL_AGENT_PROTOCOL_VERSION = 1 as const;
const OFFICIAL_AGENT_CLIENT_VERSION = "1.10.0";
const AUTH_TIMEOUT_MS = 10_000;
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
  hostId: string;
  wsUrl: string;
  token: string;
  tokenExpiresAt: string;
  refreshToken?: OfficialAgentTokenRefresher | undefined;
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
  resolve(payload: Record<string, unknown>): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

interface RunSubscription {
  handler: OfficialAgentRunFrameHandler;
  cancelRequested: boolean;
  lastSeq: number;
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

function positiveInt(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value > 0
    ? value
    : undefined;
}

export class OfficialAgentWsClient {
  readonly hostId: string;
  private readonly scope: OfficialAgentCredentialScope | undefined;
  private wsUrlValue: string;
  private tokenValue: string;
  private tokenExpiresAtValue: string;
  private refreshTokenFn?: OfficialAgentTokenRefresher | undefined;
  private readonly now: () => number;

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
  private lastRttMs: number | undefined;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectDelayMs = INITIAL_RECONNECT_DELAY_MS;

  constructor(options: OfficialAgentWsClientOptions) {
    this.hostId = options.hostId;
    this.scope = options.scope;
    this.wsUrlValue = options.wsUrl;
    this.tokenValue = options.token;
    this.tokenExpiresAtValue = options.tokenExpiresAt;
    this.refreshTokenFn = options.refreshToken;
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
        "wsUrl" | "token" | "tokenExpiresAt" | "refreshToken"
      >
    >
  ): void {
    if (next.wsUrl) this.wsUrlValue = next.wsUrl;
    if (next.token) this.tokenValue = next.token;
    if (next.tokenExpiresAt) this.tokenExpiresAtValue = next.tokenExpiresAt;
    if (next.refreshToken) this.refreshTokenFn = next.refreshToken;
  }

  isClosed(): boolean {
    return this.closed;
  }

  getAuthInfo(): OfficialAgentAuthInfo | null {
    return this.authInfo;
  }

  getLastRttMs(): number | undefined {
    return this.lastRttMs;
  }

  private tokenNeedsRefresh(): boolean {
    const expiresMs = Date.parse(this.tokenExpiresAtValue);
    if (!Number.isFinite(expiresMs)) return true;
    return expiresMs - this.now() < WS_TOKEN_REFRESH_MARGIN_MS;
  }

  private async renewToken(): Promise<boolean> {
    if (!this.refreshTokenFn) return false;
    const renewed = await this.refreshTokenFn(this.hostId);
    if (!renewed.token) return false;
    this.tokenValue = renewed.token;
    this.tokenExpiresAtValue = renewed.expiresAt;
    if (renewed.wsUrl) {
      this.wsUrlValue = renewed.wsUrl;
    }
    return true;
  }

  async ensureConnected(): Promise<OfficialAgentAuthInfo> {
    if (this.closed) {
      throw new OfficialAgentProtocolError(
        "Official Agent WebSocket client is closed.",
        "closed"
      );
    }
    if (
      this.ws &&
      this.ws.readyState === WebSocket.OPEN &&
      this.authenticated &&
      this.authInfo
    ) {
      return this.authInfo;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }
    this.authFailed = false;
    this.connectPromise = this.connectWithTokenRenewal().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  private async connectWithTokenRenewal(): Promise<OfficialAgentAuthInfo> {
    let renewedBeforeConnect = false;
    if (this.tokenNeedsRefresh() && this.refreshTokenFn) {
      try {
        renewedBeforeConnect = await this.renewToken();
      } catch {
        // Proceed with current token; gateway will answer token_expired if truly expired.
      }
    }

    try {
      return await this.openAndAuthenticate();
    } catch (error) {
      if (
        error instanceof OfficialAgentAuthError &&
        error.code === "token_expired" &&
        this.refreshTokenFn &&
        !renewedBeforeConnect &&
        !this.closed
      ) {
        this.authFailed = false;
        await this.renewToken();
        try {
          return await this.openAndAuthenticate();
        } catch (retryError) {
          if (retryError instanceof OfficialAgentAuthError) {
            this.authFailed = true;
          }
          throw retryError;
        }
      }
      if (error instanceof OfficialAgentAuthError) {
        this.authFailed = true;
      }
      throw error;
    }
  }

  private openAndAuthenticate(): Promise<OfficialAgentAuthInfo> {
    return new Promise<OfficialAgentAuthInfo>((resolve, reject) => {
      if (this.closed) {
        reject(
          new OfficialAgentProtocolError(
            "Official Agent WebSocket client is closed.",
            "closed"
          )
        );
        return;
      }

      this.stopHeartbeat();
      if (this.ws) {
        try {
          this.ws.close();
        } catch {
          // Ignore close errors on stale socket.
        }
        this.ws = null;
      }

      let ws: WebSocket;
      try {
        ws = new globalThis.WebSocket(this.wsUrlValue);
        ws.binaryType = "arraybuffer";
      } catch (error) {
        reject(
          error instanceof Error
            ? error
            : new OfficialAgentProtocolError(
                "Failed to open Official Agent WebSocket.",
                "connect_failed"
              )
        );
        return;
      }

      this.ws = ws;
      this.authenticated = false;
      const authReqId = this.allocateId("auth");
      let settled = false;
      let opened = false;

      const finishReject = (error: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(authTimer);
        if (this.ws === ws) {
          this.ws = null;
          this.authenticated = false;
        }
        try {
          ws.close();
        } catch {
          // Ignore close errors.
        }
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
          this.notifyRunsOfFatalError(error.code, error.message);
          return;
        }
        settled = true;
        clearTimeout(authTimer);
        this.authenticated = true;
        this.everAuthenticated = true;
        this.authInfo = info;
        this.reconnectDelayMs = INITIAL_RECONNECT_DELAY_MS;
        this.missedHeartbeats = 0;
        this.startHeartbeat(info.heartbeatIntervalMs);
        this.reattachActiveRuns();
        resolve(info);
      };

      const authTimer = setTimeout(() => {
        if (!opened) {
          finishReject(
            new OfficialAgentProtocolError(
              "Official Agent WebSocket connection timed out. Check your network or proxy settings.",
              "connect_timeout"
            )
          );
          return;
        }
        finishReject(
          new OfficialAgentProtocolError(
            "Official Agent authentication timed out.",
            "auth_timeout"
          )
        );
      }, AUTH_TIMEOUT_MS);

      ws.addEventListener("open", () => {
        opened = true;
        if (this.closed || this.ws !== ws) {
          finishReject(
            new OfficialAgentProtocolError("Connection cancelled.", "closed")
          );
          return;
        }
        const authFrame: OfficialAgentCloudFrame = {
          v: OFFICIAL_AGENT_PROTOCOL_VERSION,
          ch: "ctrl",
          id: authReqId,
          op: "auth",
          payload: {
            token: this.tokenValue,
            clientVersion: OFFICIAL_AGENT_CLIENT_VERSION,
            protocolVersion: OFFICIAL_AGENT_PROTOCOL_VERSION
          }
        };
        try {
          ws.send(JSON.stringify(authFrame));
        } catch (error) {
          finishReject(
            error instanceof Error
              ? error
              : new OfficialAgentProtocolError("Failed to send auth frame.")
          );
        }
      });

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
            finishReject(new OfficialAgentAuthError(message, code));
            return;
          }
        }

        this.dispatchFrame(frame);
      });

      ws.addEventListener("error", () => {
        if (!settled) {
          finishReject(
            new OfficialAgentProtocolError(
              "Official Agent WebSocket connection failed.",
              "network_error"
            )
          );
        }
      });

      ws.addEventListener("close", (event) => {
        if (this.ws === ws) {
          this.ws = null;
          this.authenticated = false;
          this.stopHeartbeat();
        }
        if (!settled) {
          finishReject(
            new OfficialAgentProtocolError(
              event.reason ||
                "Official Agent WebSocket closed during handshake.",
              "connection_closed"
            )
          );
          return;
        }
        this.rejectPendingRequests(
          new OfficialAgentProtocolError(
            event.reason || "Official Agent WebSocket disconnected.",
            "disconnected"
          )
        );
        if (!this.closed && !this.authFailed && this.everAuthenticated) {
          this.scheduleReconnect();
        }
      });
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
        ? Math.min(10_000, Math.floor(effectiveInterval * 0.8))
        : Math.max(25, effectiveInterval);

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
      const startedAt = performance.now();
      void this.sendControlPing(pingTimeoutMs)
        .then(() => {
          this.lastRttMs = Math.max(
            0,
            Math.round(performance.now() - startedAt)
          );
          this.missedHeartbeats = 0;
        })
        .catch(() => {
          if (this.closed || !this.authenticated) return;
          this.missedHeartbeats += 1;
          if (this.missedHeartbeats >= MAX_MISSED_HEARTBEATS) {
            this.missedHeartbeats = 0;
            this.forceReconnect();
          }
        })
        .finally(() => {
          this.heartbeatInFlight = false;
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
    if (ws) {
      try {
        ws.close(4000, "Heartbeat timeout");
      } catch {
        // Ignore close errors.
      }
    }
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
        if (error instanceof OfficialAgentAuthError) {
          this.authFailed = true;
          this.notifyRunsOfFatalError(error.code, error.message);
          return;
        }
        if (!this.closed && !this.authFailed) {
          this.scheduleReconnect();
        }
      });
    }, delay);
    if (this.runs.size === 0) {
      this.reconnectTimer.unref?.();
    }
  }

  private reattachActiveRuns(): void {
    for (const [runId, entry] of this.runs.entries()) {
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
                ? new OfficialAgentAuthError(message, code)
                : new OfficialAgentProtocolError(message, code)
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
            `Official Agent ${channel} request timed out.`,
            "timeout"
          )
        );
      }, timeoutMs);
      this.pending.set(id, { channel, resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify(frame));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(
          error instanceof Error
            ? error
            : new OfficialAgentProtocolError("Failed to send frame.")
        );
      }
    });
  }

  async requestCtrl(
    op: "ping" | "catalog" | "quota",
    payload: Record<string, unknown> = {},
    timeoutMs = 15_000
  ): Promise<Record<string, unknown>> {
    await this.ensureConnected();
    const id = this.allocateId("ctrl");
    return this.sendTrackedRequest(
      "ctrl",
      id,
      {
        v: OFFICIAL_AGENT_PROTOCOL_VERSION,
        ch: "ctrl",
        id,
        op,
        payload
      },
      timeoutMs
    );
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
    this.runs.clear();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.close(1000, "Client shutdown");
      } catch {
        // Ignore close errors.
      }
    }
  }
}

let activePoolEntry: { key: string; client: OfficialAgentWsClient } | null =
  null;

export function getOfficialAgentClient(
  options: OfficialAgentWsClientOptions
): OfficialAgentWsClient {
  const key = JSON.stringify([
    options.scope?.credentialGeneration,
    options.scope?.tenantId,
    options.hostId,
    options.wsUrl
  ]);
  if (
    activePoolEntry &&
    activePoolEntry.key === key &&
    !activePoolEntry.client.isClosed()
  ) {
    activePoolEntry.client.updateCredentials({
      token: options.token,
      tokenExpiresAt: options.tokenExpiresAt,
      refreshToken: options.refreshToken
    });
    return activePoolEntry.client;
  }
  if (activePoolEntry) {
    activePoolEntry.client.close();
    activePoolEntry = null;
  }
  const client = new OfficialAgentWsClient(options);
  activePoolEntry = { key, client };
  return client;
}

export async function closeOfficialAgentConnections(): Promise<void> {
  if (!activePoolEntry) return;
  const { client } = activePoolEntry;
  activePoolEntry = null;
  client.close();
}

export async function pingOfficialAgent(
  options: OfficialAgentWsClientOptions
): Promise<OfficialAgentPingResult> {
  const client = getOfficialAgentClient(options);
  const auth = await client.ensureConnected();
  const startedAt = performance.now();
  await client.requestCtrl("ping", { ts: Date.now() }, 10_000);
  const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));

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
