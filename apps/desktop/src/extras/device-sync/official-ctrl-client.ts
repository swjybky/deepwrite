import { gzipSync } from "node:zlib";
import type { SyncManifestHistory } from "@deepwrite/contracts";
import WebSocket from "ws";
import {
  decodeCtrlFrame,
  encodeCtrlFrame,
  encodePackStream,
  SYNC_CTRL_SUBPROTOCOL,
  SYNC_PROTOCOL_VERSION,
  SYNC_STREAM_FORMAT_MANIFEST,
  SYNC_STREAM_FORMAT_PACK,
  type SyncCtrlFrame
} from "./official-pack-stream";

export interface LocalSyncSnapshot {
  commitJson: string;
  contents: Map<string, string>; // fileHash -> raw UTF-8 string
}

export interface OfficialCtrlClientOptions {
  endpoint: string;
  spaceId: string;
  deviceId: string;
  getToken(): Promise<string | null>;
  refreshToken?(): Promise<string | null>;
  isBusy(): boolean;
  getSnapshot(): LocalSyncSnapshot | null;
  manifests: SyncManifestHistory;
  onOnlinePeersChanged?(
    peers: { deviceId: string; agentRunning: boolean }[]
  ): void;
  onPeerAgentIdle?(deviceId: string): void;
  onSyncNotify?(frame: Extract<SyncCtrlFrame, { type: "SYNC_NOTIFY" }>): void;
  onPullAck?(frame: Extract<SyncCtrlFrame, { type: "SYNC_PULL_ACK" }>): void;
}

export class OfficialCtrlClient {
  private ws: WebSocket | null = null;
  private stopped = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffMs = 1000;
  private lastAgentRunning = false;
  private readonly peers = new Map<string, { agentRunning: boolean }>();

  constructor(private readonly options: OfficialCtrlClientOptions) {}

  onlinePeers(): { deviceId: string; agentRunning: boolean }[] {
    return [...this.peers.entries()].map(([deviceId, info]) => ({
      deviceId,
      agentRunning: info.agentRunning
    }));
  }

  anyPeerAgentRunning(): boolean {
    for (const info of this.peers.values()) {
      if (info.agentRunning) return true;
    }
    return false;
  }

  start(): void {
    this.stopped = false;
    void this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close(1000, "bye");
    this.ws = null;
    this.peers.clear();
  }

  notifyAgentRunning(running: boolean): void {
    if (this.lastAgentRunning === running) return;
    this.lastAgentRunning = running;
    this.send({
      v: 1,
      type: "PEER_STATUS",
      device_id: this.options.deviceId,
      online: true,
      agent_running: running
    });
  }

  sendSyncNotify(input: {
    sequence: number;
    hasChanges: boolean;
    trigger: "manual" | "auto";
    noPushBack: boolean;
  }): void {
    this.send({
      v: 1,
      type: "SYNC_NOTIFY",
      origin_device_id: this.options.deviceId,
      sequence: input.sequence,
      has_changes: input.hasChanges,
      trigger: input.trigger,
      no_push_back: input.noPushBack
    });
  }

  sendPullAck(originDeviceId: string, sequence: number): void {
    this.send({
      v: 1,
      type: "SYNC_PULL_ACK",
      origin_device_id: originDeviceId,
      sequence,
      from_device_id: this.options.deviceId
    });
  }

  private send(frame: SyncCtrlFrame): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(encodeCtrlFrame(frame));
    } catch {
      // Dropped silently while reconnecting.
    }
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    const token = await this.options.getToken();
    if (!token || this.stopped) return;

    const base = this.options.endpoint.replace(/\/+$/, "");
    const wsBase = base.replace(/^http/, "ws");
    const url = `${wsBase}/v1/sync/spaces/${encodeURIComponent(this.options.spaceId)}/ctrl`;

    const ws = new WebSocket(url, [SYNC_CTRL_SUBPROTOCOL], {
      headers: { Authorization: `Bearer ${token}` },
      perMessageDeflate: false
    });
    this.ws = ws;

    ws.on("open", () => {
      this.backoffMs = 1000;
      this.lastAgentRunning = this.options.isBusy();
      this.send({
        v: 1,
        type: "HELLO",
        device_id: this.options.deviceId,
        space_id: this.options.spaceId,
        protocol_version: SYNC_PROTOCOL_VERSION,
        agent_running: this.lastAgentRunning
      });
    });

    ws.on("message", (data) => {
      const text =
        typeof data === "string"
          ? data
          : Buffer.from(data as Buffer).toString("utf8");
      let frame: SyncCtrlFrame;
      try {
        frame = decodeCtrlFrame(text);
      } catch {
        return;
      }
      this.handleFrame(frame);
    });

    ws.on("unexpected-response", (_req, res) => {
      if (res.statusCode === 401 && this.options.refreshToken) {
        void this.options.refreshToken().catch(() => null);
      }
      // With this listener ws leaves the handshake open; abort it so the socket closes.
      ws.terminate();
      this.scheduleReconnect();
    });

    ws.on("error", () => {
      // Reconnect handled by close event.
    });

    ws.on("close", () => {
      if (this.ws === ws) this.ws = null;
      this.scheduleReconnect();
    });
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const delay = Math.min(this.backoffMs, 60_000);
    this.backoffMs = Math.min(this.backoffMs * 2, 60_000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private handleFrame(frame: SyncCtrlFrame): void {
    switch (frame.type) {
      case "HELLO":
        this.peers.clear();
        for (const p of frame.online_peers ?? []) {
          this.peers.set(p.device_id, { agentRunning: p.agent_running });
        }
        this.options.onOnlinePeersChanged?.(this.onlinePeers());
        break;
      case "PING":
        this.send({ v: 1, type: "PONG", nonce: frame.nonce });
        break;
      case "PEER_STATUS": {
        const prev = this.peers.get(frame.device_id);
        if (frame.online) {
          this.peers.set(frame.device_id, {
            agentRunning: frame.agent_running
          });
          if (prev?.agentRunning && !frame.agent_running) {
            this.options.onPeerAgentIdle?.(frame.device_id);
          }
        } else {
          this.peers.delete(frame.device_id);
        }
        this.options.onOnlinePeersChanged?.(this.onlinePeers());
        break;
      }
      case "TRANSFER_PULL":
        void this.fulfillPull(frame);
        break;
      case "SYNC_NOTIFY":
        this.options.onSyncNotify?.(frame);
        break;
      case "SYNC_PULL_ACK":
        this.options.onPullAck?.(frame);
        break;
      default:
        break;
    }
  }

  private async fulfillPull(
    frame: Extract<SyncCtrlFrame, { type: "TRANSFER_PULL" }>
  ): Promise<void> {
    if (this.options.isBusy()) {
      this.send({
        v: 1,
        type: "TRANSFER_BUSY",
        transfer_id: frame.transfer_id,
        reason: "agent_running"
      });
      return;
    }
    const snapshot = this.options.getSnapshot();
    if (!snapshot) {
      this.send({
        v: 1,
        type: "TRANSFER_BUSY",
        transfer_id: frame.transfer_id,
        reason: "sync_locked"
      });
      return;
    }
    const token = await this.options.getToken();
    if (!token) return;

    const base = this.options.endpoint.replace(/\/+$/, "");
    let body: Buffer;
    let format: string;
    // Only a device that names a record is sure to take a compressed one.
    const compressed = frame.kind === "manifest" && frame.hashes?.length > 0;
    try {
      if (frame.kind === "manifest") {
        body = Buffer.from(
          this.options.manifests.answer(
            snapshot.commitJson,
            frame.hashes ?? []
          ),
          "utf8"
        );
        if (compressed) body = gzipSync(body);
        format = SYNC_STREAM_FORMAT_MANIFEST;
      } else {
        const entries = [];
        for (const hash of frame.hashes) {
          const content = snapshot.contents.get(hash);
          if (content !== undefined) {
            entries.push({ hash, content });
          }
        }
        body = encodePackStream(entries, true);
        format = SYNC_STREAM_FORMAT_PACK;
      }
    } catch {
      // An oversized pack cannot go through the relay; the requester then
      // falls back to the 3-day staging copy instead of waiting for a timeout.
      this.send({
        v: 1,
        type: "TRANSFER_BUSY",
        transfer_id: frame.transfer_id,
        reason: "sync_locked"
      });
      return;
    }
    try {
      await fetch(
        `${base}/v1/sync/transfers/${encodeURIComponent(frame.transfer_id)}/upload`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/octet-stream",
            "X-DW-Stream-Format": format,
            ...(compressed ? { "Content-Encoding": "gzip" } : {})
          },
          body: new Uint8Array(body)
        }
      );
    } catch {
      // Requester handles timeout / fallback to staging.
    }
  }
}
