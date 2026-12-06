import { Buffer } from "node:buffer";
import { z } from "zod";
import errors from "./protocol-v1/errors.json";

export const SUBPROTOCOL = "dw-mcp-tunnel.v1";
export const MCP_VERSION = errors.profile;
export const MAX_DATA = 65536;
export const MAX_HEADER = 8192;
export const WINDOW = 262144;
export const MAX_REQUEST = 20 << 20;
export const MAX_RESPONSE = 32 << 20;
export const tunnelErrors = errors;

const text = z.string().min(1);
const positive = z.number().int().positive();
const sequence = z.number().int().nonnegative();
const utc = z.iso.datetime();
const identity = z.strictObject({
  tenantId: text,
  deviceId: z.uuidv4(),
  subjectId: text,
  grantId: text,
  grantVersion: positive,
  expiresAt: utc,
  scope: z.literal("mcp:tools")
});
export type TunnelIdentity = z.infer<typeof identity>;
export const RESPONSE_HEADERS = [
  "content-type",
  "mcp-session-id",
  "allow",
  "retry-after"
] as const;
const headerValue = z
  .string()
  .max(1024)
  .refine((value) => !/[\r\n\0]/u.test(value));
const responseHeaders = z.partialRecord(z.enum(RESPONSE_HEADERS), headerValue);
const requestHeaders = z.partialRecord(
  z.enum(["accept", "content-type", "mcp-session-id", "mcp-protocol-version"]),
  headerValue
);
const version = { v: z.literal(1) };
const route = { ...version, epoch: text };
const stream = { ...route, streamId: text };
const header = z.discriminatedUnion("type", [
  z.strictObject({
    ...version,
    type: z.literal("REGISTER"),
    deviceId: z.uuidv4(),
    instanceId: text,
    desktopVersion: text,
    mcpVersions: z.array(text).nonempty(),
    capabilities: z.array(text).nonempty()
  }),
  z.strictObject({
    ...route,
    type: z.literal("REGISTERED"),
    serverTime: utc,
    keyExpiresAt: utc,
    keyVersion: positive,
    heartbeatMs: positive,
    leaseMs: positive,
    windowBytes: positive.max(WINDOW),
    maxStreams: positive
  }),
  z.strictObject({ ...route, type: z.literal("PING"), nonce: text }),
  z.strictObject({ ...route, type: z.literal("PONG"), nonce: text }),
  z.strictObject({
    ...route,
    type: z.literal("LEASE"),
    keyVersion: positive,
    leaseMs: positive,
    serverTime: utc
  }),
  z.strictObject({
    ...stream,
    type: z.literal("OPEN"),
    method: z.enum(["POST", "DELETE"]),
    headers: requestHeaders.optional(),
    traceId: text,
    timeoutMs: positive,
    auth: identity,
    reserved: z.boolean().optional()
  }),
  z.strictObject({
    ...stream,
    type: z.literal("HEAD"),
    status: z.number().int().min(200).max(599),
    headers: responseHeaders.optional()
  }),
  z.strictObject({ ...stream, type: z.literal("DATA"), seq: sequence }),
  z.strictObject({ ...stream, type: z.literal("END"), nextSeq: sequence }),
  z.strictObject({
    ...stream,
    type: z.literal("WINDOW"),
    direction: z.enum(["request", "response"]),
    creditBytes: positive.max(WINDOW)
  }),
  z.strictObject({
    ...stream,
    type: z.literal("RESET"),
    code: z.enum([
      "CLIENT_GONE",
      "TIMEOUT",
      "OVER_CAPACITY",
      "INVALID_FRAME",
      "REVOKED"
    ]),
    phase: z.enum(["not_dispatched", "outcome_unknown"]),
    traceId: text
  }),
  z
    .strictObject({
      ...route,
      type: z.literal("REVOKE"),
      grantId: text.optional(),
      keyId: text.optional(),
      version: positive,
      reason: text,
      traceId: text
    })
    .refine((f) => Boolean(f.grantId) !== Boolean(f.keyId)),
  z.strictObject({
    ...route,
    type: z.literal("REVOKED"),
    targetId: text,
    version: positive,
    traceId: text
  }),
  z.strictObject({
    ...route,
    type: z.literal("DRAIN"),
    reason: text,
    graceMs: sequence.optional()
  }),
  z.strictObject({
    ...version,
    epoch: text.optional(),
    type: z.literal("GOAWAY"),
    reason: text,
    graceMs: sequence.optional()
  })
]);
export type TunnelHeader = z.infer<typeof header>;
export type HeaderOf<T extends TunnelHeader["type"]> = Extract<
  TunnelHeader,
  { type: T }
>;
export type RevokeHeader = HeaderOf<"REVOKE">;

export function invalid(): never {
  throw new Error("INVALID_FRAME");
}

// JSON.parse already validated the grammar, but silently replaces duplicate keys.
// Only strings followed by a colon in the same object can name an object member.
function uniqueKeys(json: string) {
  const objects: Set<string>[] = [];
  for (const match of json.matchAll(/"(?:\\[\s\S]|[^"\\])*"\s*:?|[{}]/gu)) {
    const token = match[0];
    if (token === "{") objects.push(new Set());
    else if (token === "}") objects.pop();
    else if (token.endsWith(":")) {
      const name = JSON.parse(token.slice(0, -1)) as string;
      const keys = objects.at(-1);
      if (!keys || keys.has(name)) invalid();
      keys.add(name);
    }
  }
}

function validate(value: unknown, bytes: number): TunnelHeader {
  if (value && typeof value === "object" && "v" in value && value.v !== 1)
    throw new Error("INCOMPATIBLE_VERSION");
  if (!header.safeParse(value).success) invalid();
  // Preserve member order for byte-for-byte encoding of the shared release vectors.
  const parsed = value as TunnelHeader;
  if (parsed.type === "DATA" ? bytes === 0 || bytes > MAX_DATA : bytes !== 0)
    invalid();
  return parsed;
}

export function encodeFrame(
  head: TunnelHeader,
  body: Uint8Array = new Uint8Array()
): Buffer {
  validate(head, body.byteLength);
  const json = Buffer.from(JSON.stringify(head));
  if (json.length > MAX_HEADER) invalid();
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(json.length);
  return Buffer.concat([prefix, json, body]);
}

export function decodeFrame(packet: Buffer): {
  header: TunnelHeader;
  body: Buffer;
} {
  if (packet.length < 4) invalid();
  const size = packet.readUInt32BE();
  if (
    size < 2 ||
    size > MAX_HEADER ||
    size > packet.length - 4 ||
    packet.length - 4 - size > MAX_DATA
  )
    invalid();
  let value: unknown;
  try {
    const json = new TextDecoder("utf-8", { fatal: true }).decode(
      packet.subarray(4, 4 + size)
    );
    value = JSON.parse(json);
    uniqueKeys(json);
  } catch {
    invalid();
  }
  const body = packet.subarray(4 + size);
  return { header: validate(value, body.byteLength), body };
}

// One sequence per direction. Requests start open, responses start awaiting HEAD.
export class FrameSequence {
  private phase: "head" | "body" | "end";
  next = 0;
  constructor(direction: "request" | "response") {
    this.phase = direction === "response" ? "head" : "body";
  }
  accept(frame: HeaderOf<"DATA" | "HEAD" | "END">) {
    if (frame.type === "HEAD") {
      if (this.phase !== "head") invalid();
      this.phase = "body";
    } else if (frame.type === "DATA") {
      if (this.phase !== "body" || frame.seq !== this.next) invalid();
      this.next++;
    } else {
      if (this.phase !== "body" || frame.nextSeq !== this.next) invalid();
      this.phase = "end";
    }
  }
}
