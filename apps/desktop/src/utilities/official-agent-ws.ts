import { zstdCompressSync } from "node:zlib";
import {
  OfficialAgentModelSchema,
  OfficialAgentPingResultSchema,
  OfficialAgentQuotaSchema,
  type OfficialAgentModel,
  type OfficialAgentPingResult,
  type OfficialAgentQuota
} from "@deepwrite/contracts";
import { record } from "./antigravity-permission";

export const OFFICIAL_AGENT_PROTOCOL_VERSION = 1 as const;
const OFFICIAL_AGENT_CLIENT_VERSION = "1.10.0";
const AUTH_TIMEOUT_MS = 10_000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 15_000;
const MAX_MISSED_HEARTBEATS = 3;
const INITIAL_RECONNECT_DELAY_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 15_000;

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
        | "started"
        | "attach"
        | "attached"
        | "cancel"
        | "notice"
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
  tenantId: string;
  keyName: string;
  maxConcurrentRuns: number;
  quota?: OfficialAgentQuota;
  heartbeatIntervalMs: number;
}

export type OfficialAgentRunFrame = Extract<
  OfficialAgentCloudFrame,
  { ch: "run" | "acp" | "mcp" }
>;

export type OfficialAgentRunFrameHandler = (
  frame: OfficialAgentRunFrame
) => void;

export class OfficialAgentAuthError extends Error {
  readonly code = "auth_error";

  constructor(message: string) {
    super(message);
    this.name = "OfficialAgentAuthError";
  }
}

export class OfficialAgentProtocolError extends Error {
  readonly code: string;

  constructor(message: string, code = "protocol_error") {
    super(message);
    this.name = "OfficialAgentProtocolError";
    this.code = code;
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

function parseQuota(raw: unknown): OfficialAgentQuota | undefined {
  const obj = record(raw);
  if (Object.keys(obj).length === 0) return undefined;
  const unlimited =
    typeof obj.unlimited === "boolean"
      ? obj.unlimited
      : obj.mode === "unlimited";
  const normalized = {
    mode:
      obj.mode === "unlimited" ||
      obj.mode === "tokens" ||
      obj.mode === "requests"
        ? obj.mode
        : unlimited
          ? "unlimited"
          : "tokens",
    unlimited,
    limit:
      obj.limit === null || typeof obj.limit === "number" ? obj.limit : null,
    used: typeof obj.used === "number" ? obj.used : 0,
    remaining:
      obj.remaining === null || typeof obj.remaining === "number"
        ? obj.remaining
        : null
  };
  const parsed = OfficialAgentQuotaSchema.safeParse(normalized);
  return parsed.success ? parsed.data : undefined;
}

function parseModels(raw: unknown): OfficialAgentModel[] | undefined {
  const parsed = OfficialAgentModelSchema.array().safeParse(raw);
  return parsed.success ? parsed.data : undefined;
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

export class OfficialAgentWsClient {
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

  constructor(
    readonly wsUrl: string,
    readonly apiKey: string
  ) {}

  isClosed(): boolean {
    return this.closed;
  }

  getAuthInfo(): OfficialAgentAuthInfo | null {
    return this.authInfo;
  }

  getLastRttMs(): number | undefined {
    return this.lastRttMs;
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
    this.connectPromise = this.openAndAuthenticate().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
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
        ws = new globalThis.WebSocket(this.wsUrl);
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
        finishReject(
          new OfficialAgentProtocolError(
            "Official Agent authentication timed out.",
            "auth_timeout"
          )
        );
      }, AUTH_TIMEOUT_MS);

      ws.addEventListener("open", () => {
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
            apiKey: this.apiKey,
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
            const quota = parseQuota(frame.payload.quota);
            const heartbeatIntervalMs =
              typeof frame.payload.heartbeatIntervalMs === "number" &&
              Number.isFinite(frame.payload.heartbeatIntervalMs) &&
              frame.payload.heartbeatIntervalMs > 0
                ? Math.floor(frame.payload.heartbeatIntervalMs)
                : DEFAULT_HEARTBEAT_INTERVAL_MS;
            const info: OfficialAgentAuthInfo = {
              tenantId:
                typeof frame.payload.tenantId === "string"
                  ? frame.payload.tenantId
                  : "",
              keyName:
                typeof frame.payload.keyName === "string"
                  ? frame.payload.keyName
                  : "",
              maxConcurrentRuns:
                typeof frame.payload.maxConcurrentRuns === "number" &&
                frame.payload.maxConcurrentRuns > 0
                  ? Math.floor(frame.payload.maxConcurrentRuns)
                  : 1,
              ...(quota ? { quota } : {}),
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
            this.authFailed = true;
            const message =
              typeof frame.payload.message === "string" && frame.payload.message
                ? frame.payload.message
                : "Official Agent authentication failed.";
            finishReject(new OfficialAgentAuthError(message));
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
          this.notifyRunsOfFatalError("auth_failed", error.message);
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
            const message =
              typeof frame.payload.message === "string" && frame.payload.message
                ? frame.payload.message
                : `Gateway control error (${frame.op}).`;
            pending.reject(
              frame.op === "auth.error"
                ? new OfficialAgentAuthError(message)
                : new OfficialAgentProtocolError(message, frame.op)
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
        const message =
          typeof frame.payload.message === "string" && frame.payload.message
            ? frame.payload.message
            : "Gateway sync error.";
        pending.reject(new OfficialAgentProtocolError(message, "sync_error"));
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
    this.runs.set(runId, { handler, lastSeq: 0 });
    return () => {
      this.unregisterRun(runId);
    };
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
  wsUrl: string,
  apiKey: string
): OfficialAgentWsClient {
  const key = `${wsUrl}\0${apiKey}`;
  if (
    activePoolEntry &&
    activePoolEntry.key === key &&
    !activePoolEntry.client.isClosed()
  ) {
    return activePoolEntry.client;
  }
  if (activePoolEntry) {
    activePoolEntry.client.close();
    activePoolEntry = null;
  }
  const client = new OfficialAgentWsClient(wsUrl, apiKey);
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
  wsUrl: string,
  apiKey: string
): Promise<OfficialAgentPingResult> {
  const client = getOfficialAgentClient(wsUrl, apiKey);
  const auth = await client.ensureConnected();
  const startedAt = performance.now();
  await client.requestCtrl("ping", { ts: Date.now() }, 10_000);
  const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));

  let models: OfficialAgentModel[] | undefined;
  try {
    const catalogPayload = await client.requestCtrl("catalog", {}, 10_000);
    models = parseModels(catalogPayload.models);
  } catch {
    // Keep ping result usable even if catalog is temporarily unavailable.
  }

  let quota = auth.quota;
  try {
    const quotaPayload = await client.requestCtrl("quota", {}, 10_000);
    quota = parseQuota(quotaPayload.quota) ?? quota;
  } catch {
    // Fall back to quota received in ctrl.auth.ok.
  }

  return OfficialAgentPingResultSchema.parse({
    ok: true,
    latencyMs,
    ...(auth.tenantId ? { tenantId: auth.tenantId } : {}),
    ...(auth.keyName ? { keyName: auth.keyName } : {}),
    ...(auth.maxConcurrentRuns > 0
      ? { maxConcurrentRuns: auth.maxConcurrentRuns }
      : {}),
    ...(quota ? { quota } : {}),
    ...(models ? { models } : {})
  });
}
