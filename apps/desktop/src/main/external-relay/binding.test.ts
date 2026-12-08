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
import {
  officialBinding,
  readClientToken,
  relayOrigin,
  requestTicket
} from "./binding";
const origin = "https://relay.test",
  id = "eec2af0a-34c4-4b9f-a207-6db314912065";
const token = (prefix: string) =>
  prefix + "a".repeat(22) + "." + "b".repeat(43);
const issued = {
  relayUrl: origin,
  deviceId: id,
  deviceSecret: token("dwd_"),
  clientToken: token("dwc_"),
  mcpUrl: origin + "/v1/devices/" + id + "/mcp"
};
const post = vi.fn();
beforeEach(() => {
  post.mockReset();
  available.mockReturnValue(true);
  vi.stubGlobal("fetch", post);
});
afterEach(() => vi.unstubAllGlobals());
it("seals issued credentials and pins tickets to the relay origin", async () => {
  post.mockResolvedValueOnce(Response.json({ ticket: "short-ticket" }));
  const binding = officialBinding(issued, false);
  expect(JSON.stringify(binding)).not.toContain(token("dwd_"));
  expect(JSON.stringify(binding)).not.toContain(token("dwc_"));
  expect(readClientToken(binding)).toBe(token("dwc_"));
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
    [origin + "/v1/device/tickets", "error", "Bearer " + token("dwd_")]
  ]);
});
it("refuses mismatched credentials and unavailable keyrings", () => {
  expect(() =>
    officialBinding({ ...issued, mcpUrl: "https://other.test/mcp" }, false)
  ).toThrow("invalid_device");
  expect(() =>
    officialBinding({ ...issued, clientToken: token("dwd_") }, false)
  ).toThrow("invalid_device_key");
  available.mockReturnValueOnce(false);
  expect(() => officialBinding(issued, false)).toThrow(
    "secure_storage_unavailable"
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
