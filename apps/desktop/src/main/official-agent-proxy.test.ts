import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CapturedNodeHttpProxyEnv } from "./disable-node-http-proxy-env";

const mocks = vi.hoisted(() => ({
  setProxy: vi.fn(async () => undefined),
  resolveProxy: vi.fn(async (_url: string) => "DIRECT"),
  fromPartition: vi.fn(),
  captureProxyEnv: vi.fn<() => CapturedNodeHttpProxyEnv>()
}));

vi.mock("electron", () => ({
  session: { fromPartition: mocks.fromPartition }
}));
vi.mock("./network-proxy-preference", () => ({
  getCapturedNodeHttpProxyEnv: mocks.captureProxyEnv
}));

let resolveProxy: typeof import("./official-agent-proxy").resolveOfficialAgentProxy;
const target = "wss://node.example.test/v1/ws?ticket=secret";

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv("NO_PROXY", "");
  vi.stubEnv("no_proxy", "");
  mocks.captureProxyEnv.mockReturnValue({});
  mocks.resolveProxy.mockResolvedValue("DIRECT");
  mocks.setProxy.mockResolvedValue(undefined);
  mocks.fromPartition.mockReturnValue({
    setProxy: mocks.setProxy,
    resolveProxy: mocks.resolveProxy
  });
  ({ resolveOfficialAgentProxy: resolveProxy } =
    await import("./official-agent-proxy"));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Official Agent proxy resolution", () => {
  it("uses the real WebSocket target and keeps PAC order and protocol", async () => {
    mocks.resolveProxy.mockResolvedValue(
      "PROXY http.test:8080; HTTPS secure.test:8443; SOCKS socks.test:1080; SOCKS4 socks4.test:1080; SOCKS4A socks4a.test:1080; SOCKS5 [::1]:1080; DIRECT"
    );

    await expect(resolveProxy(target, true)).resolves.toEqual([
      "http://http.test:8080/",
      "https://secure.test:8443/",
      "socks4://socks.test:1080",
      "socks4://socks4.test:1080",
      "socks4a://socks4a.test:1080",
      "socks5h://[::1]:1080",
      "DIRECT"
    ]);
    expect(mocks.resolveProxy).toHaveBeenCalledExactlyOnceWith(target);
    expect(mocks.setProxy).toHaveBeenCalledExactlyOnceWith({ mode: "system" });
  });

  it("resolves system changes again and honors disabled mode without consulting proxies", async () => {
    mocks.resolveProxy.mockResolvedValueOnce("PROXY first.test:9000");
    mocks.resolveProxy.mockResolvedValueOnce("SOCKS5 second.test:1080");
    await expect(resolveProxy(target, true)).resolves.toEqual([
      "http://first.test:9000/"
    ]);
    await expect(resolveProxy(target, false)).resolves.toEqual(["DIRECT"]);
    await expect(resolveProxy(target, true)).resolves.toEqual([
      "socks5h://second.test:1080"
    ]);
    expect(mocks.resolveProxy).toHaveBeenCalledTimes(2);
    expect(mocks.setProxy).toHaveBeenCalledOnce();
  });

  it("does not use synthesized process env when PAC explicitly chooses direct", async () => {
    vi.stubEnv("HTTP_PROXY", "http://stale.test:8888");
    vi.stubEnv("HTTPS_PROXY", "http://stale.test:8888");
    await expect(resolveProxy(target, true)).resolves.toEqual(["DIRECT"]);
    expect(mocks.resolveProxy).toHaveBeenCalledWith(target);
  });

  it("prefers explicit startup proxy by target scheme and retains credentials for transport", async () => {
    mocks.captureProxyEnv.mockReturnValue({
      HTTPS_PROXY: "http://uppercase.test:8080",
      https_proxy: "https://user:p%40ss@secure.test:8443",
      HTTP_PROXY: "http://insecure.test:8080",
      ALL_PROXY: "socks5h://fallback.test:1080"
    });
    await expect(resolveProxy(target, true)).resolves.toEqual([
      "https://user:p%40ss@secure.test:8443/"
    ]);
    await expect(
      resolveProxy("ws://node.example.test/ws", true)
    ).resolves.toEqual(["http://insecure.test:8080/"]);
    expect(mocks.resolveProxy).not.toHaveBeenCalled();
  });

  it.each([
    [{ HTTP_PROXY: "proxy.test:8080" }, "http://proxy.test:8080/"],
    [{ ALL_PROXY: "socks5://proxy.test:1080" }, "socks5://proxy.test:1080"],
    [{ SOCKS_PROXY: "proxy.test:1080" }, "socks5h://proxy.test:1080"],
    [{ SOCKS_PROXY: "socks4a://proxy.test:1080" }, "socks4a://proxy.test:1080"]
  ] as const)("supports env fallback %j", async (env, expected) => {
    mocks.captureProxyEnv.mockReturnValue(env);
    await expect(resolveProxy(target, true)).resolves.toEqual([expected]);
    expect(mocks.resolveProxy).not.toHaveBeenCalled();
  });

  it.each([
    ["*", target, true],
    [".example.test", target, true],
    [".example.test", "wss://example.test/ws", true],
    ["*.example.test", "wss://example.test/ws", false],
    ["*.example.test:443", target, true],
    ["node.example.test:80", target, false],
    ["node.example.test", target, true],
    ["example.test", target, false],
    ["192.0.2.0/24", "wss://192.0.2.34/v1/ws", true],
    ["192.0.2.0/24", target, false],
    ["192.0.2.0-192.0.2.100", "wss://192.0.2.34/ws", true],
    ["192.0.2.0-192.0.2.100", "wss://192.0.2.101/ws", false],
    ["2001:db8::/32", "wss://[2001:db8::abcd]/v1/ws", true],
    ["[2001:0db8:0:0:0:0:0:abcd]", "wss://[2001:db8::abcd]/v1/ws", true],
    ["[2001:db8::abcd]:123", "wss://[2001:db8::abcd]:123/v1/ws", true],
    ["[2001:db8::abcd]:443", "wss://[2001:db8::abcd]:123/v1/ws", false]
  ] as const)("honors NO_PROXY %s for %s", async (noProxy, url, bypass) => {
    mocks.captureProxyEnv.mockReturnValue({
      HTTPS_PROXY: "http://proxy.test:8080"
    });
    vi.stubEnv("NO_PROXY", noProxy);
    await expect(resolveProxy(url, true)).resolves.toEqual([
      bypass ? "DIRECT" : "http://proxy.test:8080/"
    ]);
    expect(mocks.resolveProxy).not.toHaveBeenCalled();
  });

  it("leaves PAC policy authoritative when NO_PROXY has no accompanying explicit env proxy", async () => {
    vi.stubEnv("NO_PROXY", "*");
    mocks.resolveProxy.mockResolvedValue("PROXY system.test:8080");
    await expect(resolveProxy(target, true)).resolves.toEqual([
      "http://system.test:8080/"
    ]);
  });

  it("fails closed on unsupported explicit proxy protocol without exposing the value", async () => {
    mocks.captureProxyEnv.mockReturnValue({
      HTTPS_PROXY: "ftp://user:secret@proxy.test:21"
    });
    await expect(resolveProxy(target, true)).rejects.toThrow(
      /^Invalid or unsupported HTTPS_PROXY configuration\.$/u
    );
    expect(mocks.resolveProxy).not.toHaveBeenCalled();
  });

  it.each(["", "BOGUS secret; DIRECT", "PROXY user:secret@proxy.test; DIRECT"])(
    "fails closed on malformed or unsupported PAC routes",
    async (pac) => {
      mocks.resolveProxy.mockResolvedValue(pac);
      await expect(resolveProxy(target, true)).rejects.toThrow(
        /^(?:System proxy resolution returned no proxy routes|Unsupported or malformed system proxy route at position 1)\.$/u
      );
    }
  );

  it("preserves resolver network codes but not raw proxy or target secrets", async () => {
    mocks.resolveProxy.mockRejectedValue(
      new Error("net::ERR_PAC_SCRIPT_FAILED ticket=secret")
    );
    await expect(resolveProxy(target, true)).rejects.toThrow(
      /^System proxy resolution failed \(ERR_PAC_SCRIPT_FAILED\)\.$/u
    );
  });

  it("retries system initialization if it fails", async () => {
    mocks.setProxy.mockRejectedValueOnce(new Error("failed"));
    await expect(resolveProxy(target, true)).rejects.toThrow(
      "System proxy resolution failed."
    );
    await expect(resolveProxy(target, true)).resolves.toEqual(["DIRECT"]);
    expect(mocks.setProxy).toHaveBeenCalledTimes(2);
  });
});
