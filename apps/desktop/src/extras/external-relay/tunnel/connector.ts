import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import WebSocket from "ws";
import {
  decodeFrame,
  invalid,
  MAX_DATA,
  MAX_HEADER,
  MCP_VERSION,
  SUBPROTOCOL,
  type HeaderOf,
  type RevokeHeader,
  type TunnelHeader
} from "./frame";
import { TunnelStream, type StreamOutcome, type TunnelContext } from "./stream";
import { TunnelWriter } from "./writer";
export type { TunnelContext, RevokeHeader };
export interface TunnelState {
  status:
    | "connecting"
    | "online"
    | "retrying"
    | "draining"
    | "unpaired"
    | "conflict"
    | "incompatible"
    | "stopped";
  epoch?: string;
  leaseExpiresAt?: number;
  keyExpiresAt?: string;
  lastHeartbeatAt?: number;
  retryAt?: number;
}
export interface ConnectorOptions {
  origin: string;
  deviceId: string;
  desktopVersion: string;
  getTicket(signal: AbortSignal): Promise<string>;
  handle(request: Request, context: TunnelContext): Promise<Response>;
  onState(state: TunnelState): void;
  onRevoke(frame: RevokeHeader): Promise<void>;
  onEpochEnd(epoch: string): void;
  onStreamClosed?(context: TunnelContext, outcome: StreamOutcome): void;
}

const DEVICE_BUFFER_LIMIT = 40 << 20;
const LEASE_MS = 45_000;
type Refusal = "conflict" | "incompatible";
interface Outcome {
  online: boolean;
  refusal?: Refusal;
}

class EpochConnection {
  private readonly writer: TunnelWriter;
  private readonly recentlyClosed = new Set<string>();
  private readonly streams = new Map<string, TunnelStream>();
  private readonly revoked = new Map<string, number>();
  private keyRevoked = false;
  private registered?: HeaderOf<"REGISTERED">;
  private closed = false;
  private draining = false;
  private bytes = 0;
  private strikes = 0;
  private leaseEnd = 0;
  private leaseWallEnd = 0;
  private serverOffset = 0;
  private timeout: NodeJS.Timeout;
  private drainTimer: NodeJS.Timeout | undefined;
  private heartbeatAt = 0;
  private reservedAt: number[] = [];
  private refusal?: Refusal;
  readonly ended: Promise<Outcome>;
  private end!: (outcome: Outcome) => void;

  constructor(
    private readonly ws: WebSocket,
    private readonly options: ConnectorOptions,
    instanceId: string
  ) {
    this.ended = new Promise((resolve) => {
      this.end = resolve;
    });
    this.writer = new TunnelWriter(ws);
    this.timeout = setTimeout(() => this.close(), 5000);
    ws.on("error", () => this.close());
    ws.once("close", () => this.close());
    ws.once("open", () => {
      if (ws.protocol !== SUBPROTOCOL || ws.extensions) {
        this.close();
        return;
      }
      void this.writer
        .send({
          v: 1,
          type: "REGISTER",
          deviceId: options.deviceId,
          instanceId,
          desktopVersion: options.desktopVersion,
          mcpVersions: [MCP_VERSION],
          capabilities: ["window-v1", "revoke-v1"]
        })
        .catch(() => this.close());
    });
    ws.on("message", (data, binary) => {
      if (this.closed) return;
      try {
        if (!binary || !Buffer.isBuffer(data)) invalid();
        const { header, body } = decodeFrame(data);
        this.receive(header, body);
      } catch {
        this.close();
      }
    });
  }

  private receive(frame: TunnelHeader, body: Buffer) {
    if (!this.registered) {
      if (frame.type === "GOAWAY" && !frame.epoch) {
        if (frame.reason === "conflict") this.refusal = "conflict";
        if (frame.reason === "INCOMPATIBLE_REGISTER")
          this.refusal = "incompatible";
        this.close();
        return;
      }
      if (frame.type !== "REGISTERED") invalid();
      this.registered = frame;
      this.heartbeatAt = Date.now();
      this.lease(frame);
      return;
    }
    if (
      !("epoch" in frame) ||
      this.registered.epoch !== frame.epoch ||
      !this.live()
    )
      return this.close();
    switch (frame.type) {
      case "PING":
        this.heartbeatAt = Date.now();
        this.control({
          v: 1,
          type: "PONG",
          epoch: frame.epoch,
          nonce: frame.nonce
        });
        break;
      case "LEASE":
        this.lease(frame);
        break;
      case "GOAWAY":
      case "DRAIN":
        this.drain(frame.graceMs ?? 0, false);
        break;
      case "OPEN":
        this.open(frame);
        break;
      case "REVOKE":
        void this.revoke(frame).catch(() => this.close());
        break;
      case "DATA":
      case "WINDOW":
      case "END":
      case "RESET": {
        const stream = this.streams.get(frame.streamId);
        if (!stream) {
          // Credit and RESET can be in flight while the local writer finishes.
          if (
            frame.type !== "RESET" &&
            !(
              frame.type === "WINDOW" &&
              frame.direction === "response" &&
              this.recentlyClosed.has(frame.streamId)
            )
          )
            this.reject(frame.streamId, randomUUID(), "INVALID_FRAME");
          break;
        }
        try {
          stream.receive(frame, body);
        } catch {
          stream.reset("INVALID_FRAME");
          this.strike();
        }
        break;
      }
      default:
        invalid();
    }
  }

  private control(frame: TunnelHeader) {
    void this.writer.send(frame).catch(() => this.close());
  }

  private live() {
    return (
      !this.closed &&
      performance.now() < this.leaseEnd &&
      Date.now() < this.leaseWallEnd &&
      Date.now() < Date.parse(this.registered!.keyExpiresAt)
    );
  }

  private lease(frame: HeaderOf<"REGISTERED" | "LEASE">) {
    const registration = this.registered!;
    if (registration.keyVersion !== frame.keyVersion) return this.close();
    this.serverOffset = Date.parse(frame.serverTime) - performance.now();
    const ttl = Math.min(
      LEASE_MS,
      frame.leaseMs,
      Date.parse(registration.keyExpiresAt) -
        Math.max(Date.now(), Date.parse(frame.serverTime))
    );
    if (ttl <= 0) return this.close();
    this.leaseEnd = performance.now() + ttl;
    this.leaseWallEnd = Date.now() + ttl;
    clearTimeout(this.timeout);
    this.timeout = setTimeout(() => this.close(), ttl);
    this.options.onState({
      status: this.draining ? "draining" : "online",
      epoch: frame.epoch,
      leaseExpiresAt: Date.now() + ttl,
      keyExpiresAt: registration.keyExpiresAt,
      lastHeartbeatAt: this.heartbeatAt
    });
  }

  private reject(
    streamId: string,
    traceId: string,
    code: HeaderOf<"RESET">["code"]
  ) {
    this.control({
      v: 1,
      type: "RESET",
      epoch: this.registered!.epoch,
      streamId,
      traceId,
      code,
      phase: "not_dispatched"
    });
    if (code === "INVALID_FRAME") this.strike();
  }
  private strike() {
    if (++this.strikes >= 8) this.close();
  }

  private open(frame: HeaderOf<"OPEN">) {
    const registration = this.registered!;
    if (this.recentlyClosed.has(frame.streamId))
      return this.reject(frame.streamId, frame.traceId, "INVALID_FRAME");
    const old = this.streams.get(frame.streamId);
    if (old) {
      old.reset("INVALID_FRAME");
      this.strike();
      return;
    }
    const valid = () =>
      this.live() &&
      !this.keyRevoked &&
      frame.auth.deviceId === this.options.deviceId &&
      frame.auth.grantVersion > (this.revoked.get(frame.auth.grantId) ?? 0) &&
      Date.parse(frame.auth.expiresAt) >
        Math.max(Date.now(), performance.now() + this.serverOffset);
    if (!valid()) return this.reject(frame.streamId, frame.traceId, "REVOKED");
    if (this.draining)
      return this.reject(frame.streamId, frame.traceId, "OVER_CAPACITY");
    const streams = [...this.streams.values()];
    const ordinary = streams.filter((s) => !s.open.reserved);
    if (frame.reserved) {
      this.reservedAt = this.reservedAt.filter(
        (stamp) => performance.now() - stamp < 1000
      );
      if (this.reservedAt.length >= 8 || streams.length !== ordinary.length)
        return this.reject(frame.streamId, frame.traceId, "OVER_CAPACITY");
      this.reservedAt.push(performance.now());
    } else if (
      ordinary.length >= Math.min(16, registration.maxStreams) ||
      ordinary.filter((s) => s.open.auth.grantId === frame.auth.grantId)
        .length >= 4
    ) {
      return this.reject(frame.streamId, frame.traceId, "OVER_CAPACITY");
    }
    const stream = new TunnelStream(
      frame,
      registration.windowBytes,
      performance.now() + this.serverOffset,
      {
        writer: this.writer,
        handle: this.options.handle,
        onStreamClosed: this.options.onStreamClosed,
        active: valid,
        reserve: (bytes) => {
          if (this.bytes + bytes > DEVICE_BUFFER_LIMIT) return false;
          this.bytes += bytes;
          return true;
        },
        done: () => {
          this.streams.delete(frame.streamId);
          this.recentlyClosed.add(frame.streamId);
          if (this.recentlyClosed.size > 1024)
            this.recentlyClosed.delete(
              this.recentlyClosed.values().next().value!
            );
        }
      }
    );
    this.streams.set(frame.streamId, stream);
  }

  private async revoke(frame: RevokeHeader) {
    if (frame.grantId)
      this.revoked.set(
        frame.grantId,
        Math.max(frame.version, this.revoked.get(frame.grantId) ?? 0)
      );
    else if (frame.version >= this.registered!.keyVersion)
      this.keyRevoked = true;
    for (const stream of this.streams.values()) {
      if (
        this.keyRevoked ||
        (stream.open.auth.grantId === frame.grantId &&
          stream.open.auth.grantVersion <= frame.version)
      )
        stream.finish(true);
    }
    await this.options.onRevoke(frame);
    if (!this.live()) return;
    await this.writer.send({
      v: 1,
      type: "REVOKED",
      epoch: frame.epoch,
      targetId: (frame.grantId ?? frame.keyId)!,
      version: frame.version,
      traceId: frame.traceId
    });
    if (this.keyRevoked || this.revoked.size >= 4096) this.close();
  }

  drain(graceMs: number, announce = true) {
    if (this.closed || this.draining) return;
    if (!this.registered) return this.close();
    this.draining = true;
    const grace = Math.min(5000, Math.max(0, graceMs));
    this.options.onState({ status: "draining", epoch: this.registered.epoch });
    if (announce) {
      const packet = {
        v: 1 as const,
        type: "DRAIN" as const,
        epoch: this.registered.epoch,
        reason: "shutdown",
        graceMs: grace
      };
      void this.writer.send(packet).then(
        () => {
          if (!this.streams.size || !grace) this.close();
        },
        () => this.close()
      );
    }
    this.drainTimer = setTimeout(() => this.close(), grace || 100);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.writer.close();
    clearTimeout(this.timeout);
    clearTimeout(this.drainTimer);
    for (const stream of this.streams.values()) stream.finish(true);
    if (this.registered) this.options.onEpochEnd(this.registered.epoch);
    this.ws.terminate();
    this.end({
      online: !!this.registered,
      ...(this.refusal ? { refusal: this.refusal } : {})
    });
  }
}

export function startRelayConnector(options: ConnectorOptions) {
  const url = new URL(options.origin);
  if (
    url.origin !== options.origin ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname))
    )
  )
    throw new Error("invalid_relay_origin");
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/v1/tunnel";
  const stop = new AbortController();
  const instanceId = randomUUID();
  let connection: EpochConnection | undefined;

  async function run() {
    let backoff = 1000;
    let conflictSince: number | undefined;
    while (!stop.signal.aborted) {
      options.onState({ status: "connecting" });
      let refused = false;
      try {
        const ticket = await options.getTicket(
          AbortSignal.any([stop.signal, AbortSignal.timeout(10000)])
        );
        if (stop.signal.aborted) break;
        const ws = new WebSocket(url, SUBPROTOCOL, {
          headers: { authorization: "Bearer " + ticket },
          perMessageDeflate: false,
          followRedirects: false,
          handshakeTimeout: 5000,
          maxPayload: 4 + MAX_HEADER + MAX_DATA
        });
        connection = new EpochConnection(ws, options, instanceId);
        const result = await connection.ended;
        connection = undefined;
        if (result.refusal === "incompatible" && !stop.signal.aborted) {
          options.onState({ status: "incompatible" });
          return;
        }
        refused = result.refusal === "conflict";
        if (refused) conflictSince ??= Date.now();
        if (result.online) {
          backoff = 1000;
          conflictSince = undefined;
        }
      } catch (error) {
        if (error instanceof Error && error.message === "invalid_device_key") {
          options.onState({ status: "unpaired" });
          return;
        }
      }
      if (!stop.signal.aborted) {
        // After a network drop the relay holds our own old connection until its
        // lease ends. Only a conflict that outlives it means another computer.
        const ownLease =
          conflictSince !== undefined && Date.now() - conflictSince <= LEASE_MS;
        const limit = ownLease ? Math.min(backoff, 15_000) : backoff;
        const retry = Math.floor(Math.random() * limit);
        options.onState({
          status: refused && !ownLease ? "conflict" : "retrying",
          retryAt: Date.now() + retry
        });
        await delay(retry, undefined, { signal: stop.signal }).catch(() => {});
        backoff = Math.min(backoff * 2, 60000);
      }
    }
    options.onState({ status: "stopped" });
  }
  const finished = run();
  return {
    async stop(graceMs = 0) {
      stop.abort();
      connection?.drain(graceMs);
      await finished;
    }
  };
}
