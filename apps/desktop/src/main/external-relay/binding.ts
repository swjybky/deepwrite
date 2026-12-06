import { safeStorage } from "electron";
import { z } from "zod";
import {
  readPrivateJson,
  writePrivateJson
} from "../../extras/external-control/control-state-file";

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const deviceSecret = /^dwd_[\w-]{22}\.[\w-]{43}$/u;
const pairingCode = /^dwp_[\w-]{22}\.[\w-]{43}$/u;
const Config = z.object({
  enabled: z.boolean(),
  binding: z
    .object({
      origin: z.string(),
      deviceId: z.string().regex(uuid),
      ciphertext: z.string(),
      suffix: z.string().max(4)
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

export async function pairDevice(
  serviceUrl: string,
  deviceId: string,
  credential: string,
  allowLoopback: boolean
) {
  const origin = relayOrigin(serviceUrl, allowLoopback);
  if (!uuid.test(deviceId)) throw Error("invalid_device");
  // Check the keyring before consuming a single-use code.
  seal("relay-keyring-check");
  let secret = credential;
  if (pairingCode.test(credential)) {
    const result = await authPost(origin, "/v1/device/pair", credential);
    if (
      result.mcpUrl !== origin + "/v1/devices/" + deviceId + "/mcp" ||
      typeof result.secret !== "string"
    )
      throw Error("invalid_device");
    secret = result.secret;
  }
  if (!deviceSecret.test(secret)) throw Error("invalid_device_key");
  return {
    origin,
    deviceId,
    ciphertext: seal(JSON.stringify({ origin, deviceId, secret })),
    suffix: secret.slice(-4)
  };
}

export async function readConfig(path: string): Promise<RelayConfig> {
  return (await readPrivateJson(path, Config)) ?? { enabled: false };
}
export function writeConfig(path: string, config: RelayConfig) {
  return writePrivateJson(path, config);
}
