import { safeStorage } from "electron";
import { z } from "zod";
import {
  readPrivateJson,
  writePrivateJson
} from "../../extras/external-control/control-state-file";

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const deviceSecret = /^dwd_[\w-]{22}\.[\w-]{43}$/u;
const clientToken = /^dwc_[\w-]{22}\.[\w-]{43}$/u;
const Config = z.object({
  enabled: z.boolean(),
  binding: z
    .object({
      origin: z.string(),
      deviceId: z.string().regex(uuid),
      ciphertext: z.string(),
      suffix: z.string().max(4),
      mcpUrl: z.string().optional(),
      client: z.string().optional()
    })
    .optional()
});
export type RelayConfig = z.infer<typeof Config>;

export function relayOrigin(input: string, allowLoopback: boolean): string {
  const url = new URL(input);
  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.href !== url.origin + "/" ||
    !(
      url.protocol === "https:" ||
      (allowLoopback &&
        url.protocol === "http:" &&
        ["127.0.0.1", "[::1]"].includes(url.hostname))
    )
  )
    throw Error("invalid_origin");
  return url.origin;
}

export function seal(value: string): string {
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === "linux" &&
      safeStorage.getSelectedStorageBackend() === "basic_text")
  )
    throw Error("secure_storage_unavailable");
  return safeStorage.encryptString(value).toString("base64");
}
export function unseal(value: string): string {
  return safeStorage.decryptString(Buffer.from(value, "base64"));
}

async function authPost(
  origin: string,
  path: string,
  bearer: string,
  signal?: AbortSignal
) {
  const timeout = AbortSignal.timeout(8_000);
  const response = await fetch(origin + path, {
    method: "POST",
    redirect: "error",
    headers: { Authorization: "Bearer " + bearer },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error(
      response.status === 401 ? "invalid_device_key" : "relay_unavailable"
    );
  }
  const reader = response.body?.getReader();
  if (!reader) throw Error("invalid_response");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.length;
      if (bytes > 8192) throw Error("invalid_response");
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<
      string,
      unknown
    >;
  } finally {
    await reader.cancel();
  }
}

export async function requestTicket(
  binding: NonNullable<RelayConfig["binding"]>,
  signal?: AbortSignal
) {
  let secret: string;
  try {
    const record = JSON.parse(unseal(binding.ciphertext));
    if (
      record.origin !== binding.origin ||
      record.deviceId !== binding.deviceId ||
      !deviceSecret.test(record.secret)
    )
      throw Error();
    secret = record.secret;
  } catch {
    throw Error("invalid_device_key");
  }
  const { ticket } = await authPost(
    binding.origin,
    "/v1/device/tickets",
    secret,
    signal
  );
  if (typeof ticket !== "string" || !ticket || ticket.length > 2048)
    throw Error("invalid_response");
  return ticket;
}

// Credentials issued by the official site at activation; the device key never
// leaves Main and the client token is sealed so it can be shown again on request.
export function officialBinding(
  input: {
    relayUrl: string;
    deviceId: string;
    deviceSecret: string;
    clientToken: string;
    mcpUrl: string;
  },
  allowLoopback: boolean
) {
  const origin = relayOrigin(input.relayUrl, allowLoopback);
  if (
    !uuid.test(input.deviceId) ||
    input.mcpUrl !== origin + "/v1/devices/" + input.deviceId + "/mcp"
  )
    throw Error("invalid_device");
  if (
    !deviceSecret.test(input.deviceSecret) ||
    !clientToken.test(input.clientToken)
  )
    throw Error("invalid_device_key");
  return {
    origin,
    deviceId: input.deviceId,
    ciphertext: seal(
      JSON.stringify({
        origin,
        deviceId: input.deviceId,
        secret: input.deviceSecret
      })
    ),
    suffix: input.deviceSecret.slice(-4),
    mcpUrl: input.mcpUrl,
    client: seal(input.clientToken)
  };
}

export function readClientToken(
  binding: NonNullable<RelayConfig["binding"]>
): string {
  if (!binding.client) throw Error("invalid_device_key");
  const token = unseal(binding.client);
  if (!clientToken.test(token)) throw Error("invalid_device_key");
  return token;
}

export async function readConfig(path: string): Promise<RelayConfig> {
  return (await readPrivateJson(path, Config)) ?? { enabled: false };
}
export function writeConfig(path: string, config: RelayConfig) {
  return writePrivateJson(path, config);
}
