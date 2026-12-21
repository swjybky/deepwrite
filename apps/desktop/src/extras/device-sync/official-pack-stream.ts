import { sha256Hex } from "@deepwrite/shared/node";
import { gunzipSync, gzipSync } from "node:zlib";

export { sha256Hex };

export const SYNC_PROTOCOL_VERSION = "dw-sync.v1";
export const SYNC_CTRL_SUBPROTOCOL = "dw-sync-ctrl.v1";
export const SYNC_STREAM_FORMAT_PACK = "pack-stream-v1";
export const SYNC_STREAM_FORMAT_MANIFEST = "manifest";
export const SYNC_MAX_CTRL_BYTES = 16384;
export const SYNC_MAX_PACK_HEADER_BYTES = 4096;
export const SYNC_MAX_OBJECT_BYTES = 20 * 1024 * 1024;
export const SYNC_MAX_STREAM_RAW_BYTES = 64 * 1024 * 1024;

const HASH_RE = /^[0-9a-f]{64}$/;
const VALID_BUSY = new Set(["agent_running", "editor_saving", "sync_locked"]);
const VALID_TRIGGER = new Set(["manual", "auto"]);
const VALID_KIND = new Set(["manifest", "objects"]);
const VALID_ENC = new Set(["identity", "gzip"]);

export type SyncBusyReason = "agent_running" | "editor_saving" | "sync_locked";
export type SyncNotifyTrigger = "manual" | "auto";

export type SyncCtrlFrame =
  | {
      v: 1;
      type: "HELLO";
      device_id: string;
      space_id: string;
      protocol_version: string;
      agent_running: boolean;
      server_time?: string;
      heartbeat_ms?: number;
      online_peers?: { device_id: string; agent_running: boolean }[];
    }
  | { v: 1; type: "PING"; nonce: string }
  | { v: 1; type: "PONG"; nonce: string }
  | {
      v: 1;
      type: "PEER_STATUS";
      device_id: string;
      online: boolean;
      agent_running: boolean;
    }
  | {
      v: 1;
      type: "TRANSFER_PULL";
      transfer_id: string;
      kind: "manifest" | "objects";
      hashes: string[];
      deadline_ms: number;
    }
  | {
      v: 1;
      type: "TRANSFER_BUSY";
      transfer_id: string;
      reason: SyncBusyReason;
    }
  | {
      v: 1;
      type: "SYNC_NOTIFY";
      origin_device_id: string;
      sequence: number;
      has_changes: boolean;
      trigger: SyncNotifyTrigger;
      no_push_back: boolean;
    }
  | {
      v: 1;
      type: "SYNC_PULL_ACK";
      origin_device_id: string;
      sequence: number;
      from_device_id: string;
    };

export const OFFICIAL_SYNC_ERROR_MESSAGES: Record<string, string> = {
  SYNC_AUTH_EXPIRED: "官方同步登录已失效，请重新登录官方小站。",
  SYNC_DEVICE_LIMIT:
    "当前账号已达到免费官方同步设备上限（5 台），请先移除旧设备。",
  SYNC_QUOTA_EXCEEDED:
    "云端 3 天临时中转空间已达上限（200 MB），请同时打开另一台设备直传同步，或精简同步范围。",
  SYNC_OBJECT_TOO_LARGE: "单个同步文件超过 20 MB 限制，无法写入云端中转。",
  SYNC_STAGING_EXPIRED:
    "其他设备 3 天前的临时中转已自动清除。请同时打开两台设备直传同步，或在源设备重新点一次同步。",
  SYNC_PEER_BUSY:
    "对端设备正在写作或生成中，已切换为 3 天云端中转或请稍后重试。",
  SYNC_PEER_OFFLINE:
    "对端设备已离线，请同时打开两台设备直传同步，或改用 3 天云端中转。",
  SYNC_INTEGRITY_FAILED: "同步文件内容校验失败，已拒绝写入。",
  SYNC_BATCH_INCOMPLETE: "同步批次文件不完整，未提交生效。",
  SYNC_CONFLICT_STATE: "同步状态已发生变化，请刷新后重试。"
};

export function officialSyncErrorText(code: string | undefined): string {
  if (code && OFFICIAL_SYNC_ERROR_MESSAGES[code]) {
    return OFFICIAL_SYNC_ERROR_MESSAGES[code];
  }
  return "官方同步服务暂时不可用，请稍后重试。";
}

function hasDuplicateKeys(raw: string): boolean {
  const seen = new Set<string>();
  const re = /"((?:\\.|[^"\\])*)"\s*:/g;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      if (depth === 1) {
        re.lastIndex = i;
        const m = re.exec(raw);
        if (m && m.index === i) {
          const key = JSON.parse(`"${m[1]}"`) as string;
          if (seen.has(key)) return true;
          seen.add(key);
          i = re.lastIndex - 1;
          continue;
        }
      }
      inStr = true;
    } else if (ch === "{" || ch === "[") {
      depth++;
    } else if (ch === "}" || ch === "]") {
      depth--;
    }
  }
  return false;
}

const ALLOWED_CTRL_KEYS = new Set([
  "v",
  "type",
  "device_id",
  "space_id",
  "protocol_version",
  "agent_running",
  "server_time",
  "heartbeat_ms",
  "online_peers",
  "nonce",
  "online",
  "transfer_id",
  "kind",
  "hashes",
  "deadline_ms",
  "reason",
  "origin_device_id",
  "sequence",
  "has_changes",
  "trigger",
  "no_push_back",
  "from_device_id"
]);

export function decodeCtrlFrame(raw: string): SyncCtrlFrame {
  const byteLen = Buffer.byteLength(raw, "utf8");
  if (byteLen < 2 || byteLen > SYNC_MAX_CTRL_BYTES) {
    throw new Error("INVALID_FRAME");
  }
  if (hasDuplicateKeys(raw)) {
    throw new Error("INVALID_FRAME");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("INVALID_FRAME");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("INVALID_FRAME");
  }
  const obj = parsed as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_CTRL_KEYS.has(key)) throw new Error("INVALID_FRAME");
  }
  if (obj.v !== 1) throw new Error("INCOMPATIBLE_VERSION");

  switch (obj.type) {
    case "HELLO":
      if (
        typeof obj.device_id !== "string" ||
        !obj.device_id ||
        typeof obj.space_id !== "string" ||
        !obj.space_id ||
        typeof obj.protocol_version !== "string" ||
        !obj.protocol_version ||
        typeof obj.agent_running !== "boolean"
      ) {
        throw new Error("INVALID_FRAME");
      }
      return obj as SyncCtrlFrame;
    case "PING":
    case "PONG":
      if (typeof obj.nonce !== "string" || !obj.nonce) {
        throw new Error("INVALID_FRAME");
      }
      return obj as SyncCtrlFrame;
    case "PEER_STATUS":
      if (
        typeof obj.device_id !== "string" ||
        !obj.device_id ||
        typeof obj.online !== "boolean" ||
        typeof obj.agent_running !== "boolean"
      ) {
        throw new Error("INVALID_FRAME");
      }
      return obj as SyncCtrlFrame;
    case "TRANSFER_PULL":
      if (
        typeof obj.transfer_id !== "string" ||
        !obj.transfer_id ||
        typeof obj.kind !== "string" ||
        !VALID_KIND.has(obj.kind) ||
        typeof obj.deadline_ms !== "number" ||
        !Number.isSafeInteger(obj.deadline_ms) ||
        obj.deadline_ms <= 0
      ) {
        throw new Error("INVALID_FRAME");
      }
      if (
        obj.kind === "objects" &&
        (!Array.isArray(obj.hashes) || obj.hashes.length === 0)
      ) {
        throw new Error("INVALID_FRAME");
      }
      if (Array.isArray(obj.hashes)) {
        for (const h of obj.hashes) {
          if (typeof h !== "string" || !HASH_RE.test(h)) {
            throw new Error("INVALID_FRAME");
          }
        }
      }
      return obj as SyncCtrlFrame;
    case "TRANSFER_BUSY":
      if (
        typeof obj.transfer_id !== "string" ||
        !obj.transfer_id ||
        typeof obj.reason !== "string" ||
        !VALID_BUSY.has(obj.reason)
      ) {
        throw new Error("INVALID_FRAME");
      }
      return obj as SyncCtrlFrame;
    case "SYNC_NOTIFY":
      if (
        typeof obj.origin_device_id !== "string" ||
        !obj.origin_device_id ||
        typeof obj.sequence !== "number" ||
        !Number.isSafeInteger(obj.sequence) ||
        obj.sequence < 0 ||
        typeof obj.has_changes !== "boolean" ||
        typeof obj.trigger !== "string" ||
        !VALID_TRIGGER.has(obj.trigger) ||
        typeof obj.no_push_back !== "boolean"
      ) {
        throw new Error("INVALID_FRAME");
      }
      return obj as SyncCtrlFrame;
    case "SYNC_PULL_ACK":
      if (
        typeof obj.origin_device_id !== "string" ||
        !obj.origin_device_id ||
        typeof obj.sequence !== "number" ||
        !Number.isSafeInteger(obj.sequence) ||
        obj.sequence < 0 ||
        typeof obj.from_device_id !== "string" ||
        !obj.from_device_id
      ) {
        throw new Error("INVALID_FRAME");
      }
      return obj as SyncCtrlFrame;
    default:
      throw new Error("INVALID_FRAME");
  }
}

export function encodeCtrlFrame(frame: SyncCtrlFrame): string {
  const raw = JSON.stringify(frame);
  decodeCtrlFrame(raw);
  return raw;
}

export interface PackEntry {
  hash: string;
  content: string;
}

export function encodePackStream(entries: PackEntry[], useGzip = true): Buffer {
  const chunks: Buffer[] = [];
  let totalRaw = 0;
  for (const entry of entries) {
    const raw = Buffer.from(entry.content, "utf8");
    const hash = sha256Hex(raw);
    if (hash !== entry.hash) throw new Error("SYNC_INTEGRITY_FAILED");
    if (raw.length > SYNC_MAX_OBJECT_BYTES) {
      throw new Error("SYNC_OBJECT_TOO_LARGE");
    }
    totalRaw += raw.length;
    if (totalRaw > SYNC_MAX_STREAM_RAW_BYTES) {
      throw new Error("SYNC_OBJECT_TOO_LARGE");
    }
    const encoding = useGzip ? "gzip" : "identity";
    const body = useGzip ? gzipSync(raw) : raw;
    const header = Buffer.from(
      JSON.stringify({ hash, rawBytes: raw.length, encoding }),
      "utf8"
    );
    if (header.length < 2 || header.length > SYNC_MAX_PACK_HEADER_BYTES) {
      throw new Error("INVALID_PACK_STREAM");
    }
    const hLen = Buffer.alloc(4);
    hLen.writeUInt32BE(header.length, 0);
    const bLen = Buffer.alloc(4);
    bLen.writeUInt32BE(body.length, 0);
    chunks.push(hLen, header, bLen, body);
  }
  chunks.push(Buffer.alloc(4));
  return Buffer.concat(chunks);
}

export function decodePackStream(packet: Buffer): PackEntry[] {
  let off = 0;
  let totalRaw = 0;
  const entries: PackEntry[] = [];
  while (true) {
    if (off + 4 > packet.length) throw new Error("INVALID_PACK_STREAM");
    const hLen = packet.readUInt32BE(off);
    off += 4;
    if (hLen === 0) break;
    if (
      hLen < 2 ||
      hLen > SYNC_MAX_PACK_HEADER_BYTES ||
      off + hLen > packet.length
    ) {
      throw new Error("INVALID_PACK_STREAM");
    }
    const headerText = new TextDecoder("utf-8", { fatal: true }).decode(
      packet.subarray(off, off + hLen)
    );
    off += hLen;
    if (hasDuplicateKeys(headerText)) throw new Error("INVALID_PACK_STREAM");
    const header = JSON.parse(headerText) as {
      hash?: unknown;
      rawBytes?: unknown;
      encoding?: unknown;
    };
    if (
      typeof header.hash !== "string" ||
      !HASH_RE.test(header.hash) ||
      typeof header.encoding !== "string" ||
      !VALID_ENC.has(header.encoding) ||
      typeof header.rawBytes !== "number" ||
      !Number.isSafeInteger(header.rawBytes) ||
      header.rawBytes < 0
    ) {
      throw new Error("INVALID_PACK_STREAM");
    }
    if (
      header.rawBytes > SYNC_MAX_OBJECT_BYTES ||
      totalRaw + header.rawBytes > SYNC_MAX_STREAM_RAW_BYTES
    ) {
      throw new Error("SYNC_OBJECT_TOO_LARGE");
    }
    if (off + 4 > packet.length) throw new Error("INVALID_PACK_STREAM");
    const bLen = packet.readUInt32BE(off);
    off += 4;
    if (off + bLen > packet.length) throw new Error("INVALID_PACK_STREAM");
    const body = packet.subarray(off, off + bLen);
    off += bLen;
    const raw =
      header.encoding === "gzip"
        ? gunzipSync(body, { maxOutputLength: SYNC_MAX_OBJECT_BYTES })
        : body;
    if (raw.length !== header.rawBytes)
      throw new Error("SYNC_INTEGRITY_FAILED");
    if (sha256Hex(raw) !== header.hash)
      throw new Error("SYNC_INTEGRITY_FAILED");
    totalRaw += header.rawBytes;
    entries.push({ hash: header.hash, content: raw.toString("utf8") });
  }
  if (off !== packet.length) throw new Error("INVALID_PACK_STREAM");
  return entries;
}
