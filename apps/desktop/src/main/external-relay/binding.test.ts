import { afterEach, beforeEach, expect, it, vi } from "vitest";
const available = vi.hoisted(() => vi.fn(() => true));
vi.mock("electron", () => ({
  safeStorage: {
    isEncryptionAvailable: available,
    encryptString: (value: string) =>
      Buffer.from(value.split("").reverse().join("")),
    decryptString: (v: Buffer) => v.toString().split("").reverse().join(""),
    getSelectedStorageBackend: () => "gnome_libsecret"
  }
}));
import { relayOrigin, pairDevice, requestTicket } from "./binding";
const origin = "https://relay.test",
  id = "eec2af0a-34c4-4b9f-a207-6db314912065";
const token = (prefix: string) =>
  prefix + "a".repeat(22) + "." + "b".repeat(43);
const post = vi.fn();
beforeEach(() => {
  post.mockReset();
  available.mockReturnValue(true);
  vi.stubGlobal("fetch", post);
});
afterEach(() => vi.unstubAllGlobals());
it("pins pairing and tickets to one origin and returns ciphertext", async () => {
  post
    .mockResolvedValueOnce(
      Response.json({
        mcpUrl: origin + "/v1/devices/" + id + "/mcp",
        secret: token("dwd_")
      })
    )
    .mockResolvedValueOnce(Response.json({ ticket: "short-ticket" }));
  const binding = await pairDevice(origin, id, token("dwp_"), false);
  expect(JSON.stringify(binding)).not.toContain(token("dwd_"));
  await expect(
    requestTicket({ ...binding, origin: "https://other.test" })
  ).rejects.toThrow("invalid_device_key");
  expect(await requestTicket(binding)).toBe("short-ticket");
  expect(
    post.mock.calls.map((c) => [
      c[0],
      c[1].redirect,
      c[1].headers.Authorization
    ])
  ).toEqual([
    [origin + "/v1/device/pair", "error", "Bearer " + token("dwp_")],
    [origin + "/v1/device/tickets", "error", "Bearer " + token("dwd_")]
  ]);
});
it("refuses mismatched device binding and unavailable keyrings", async () => {
  available.mockReturnValueOnce(false);
  await expect(pairDevice(origin, id, token("dwp_"), false)).rejects.toThrow(
    "secure_storage_unavailable"
  );
  expect(post).not.toHaveBeenCalled();
  post.mockResolvedValueOnce(
    Response.json({ mcpUrl: "https://other.test", secret: token("dwd_") })
  );
  await expect(pairDevice(origin, id, token("dwp_"), false)).rejects.toThrow(
    "invalid_device"
  );
});
it("restricts plain HTTP to development loopback and rejects URL credentials", () => {
  for (const source of [
    "http://127.0.0.1",
    "http://relay.test",
    "https://user@relay.test",
    "https://relay.test/?token",
    "https://relay.test/prefix",
    "https://relay.test/#abc"
  ])
    expect(() => relayOrigin(source, false)).toThrow();
  expect(relayOrigin("http://127.0.0.1:8180", true)).toBe(
    "http://127.0.0.1:8180"
  );
});
