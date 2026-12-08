import { beforeEach, describe, expect, it, vi } from "vitest";

const isReady = vi.fn(() => true);
const setProxy = vi.fn(async (): Promise<void> => undefined);
const closeAllConnections = vi.fn(async () => undefined);
const resolveProxy = vi.fn(async () => "DIRECT");

vi.mock("electron", () => ({
  app: { isReady },
  session: {
    defaultSession: { setProxy, closeAllConnections, resolveProxy }
  }
}));

let preference: typeof import("./network-proxy-preference");

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  isReady.mockReturnValue(true);
  setProxy.mockResolvedValue(undefined);
  closeAllConnections.mockResolvedValue(undefined);
  resolveProxy.mockResolvedValue("DIRECT");
  preference = await import("./network-proxy-preference");
});

describe("applyNetworkProxyPreference", () => {
  it("uses Chromium system proxy when enabled and direct mode when disabled", async () => {
    preference.applyNetworkProxyPreference(true);
    await preference.waitForNetworkProxyPreference();
    expect(setProxy).toHaveBeenCalledWith({ mode: "system" });
    preference.applyNetworkProxyPreference(false);
    await preference.waitForNetworkProxyPreference();
    expect(setProxy).toHaveBeenCalledWith({ mode: "direct" });
    expect(closeAllConnections).toHaveBeenCalledTimes(2);
  });

  it("does not touch Chromium session before the app is ready", () => {
    isReady.mockReturnValueOnce(false);
    preference.applyNetworkProxyPreference(false);
    expect(setProxy).not.toHaveBeenCalled();
  });

  it("waits for a pending setting before reporting the network ready", async () => {
    let release: (() => void) | undefined;
    setProxy.mockReturnValueOnce(
      new Promise<void>((resolve) => (release = resolve))
    );
    preference.applyNetworkProxyPreference(true);
    let ready = false;
    const pending = preference.waitForNetworkProxyPreference().then(() => {
      ready = true;
    });
    await Promise.resolve();
    expect(ready).toBe(false);
    expect(closeAllConnections).not.toHaveBeenCalled();
    release!();
    await pending;
    expect(ready).toBe(true);
    expect(closeAllConnections).toHaveBeenCalledOnce();
  });

  it("applies rapid changes in order and closes old pooled connections", async () => {
    let release: (() => void) | undefined;
    setProxy.mockReturnValueOnce(
      new Promise<void>((resolve) => (release = resolve))
    );
    preference.applyNetworkProxyPreference(true);
    preference.applyNetworkProxyPreference(false);
    release!();
    await preference.waitForNetworkProxyPreference();
    expect(setProxy.mock.calls).toEqual([
      [{ mode: "system" }],
      [{ mode: "direct" }]
    ]);
    expect(closeAllConnections.mock.invocationCallOrder[0]).toBeLessThan(
      setProxy.mock.invocationCallOrder[1]!
    );
  });

  it("does not reset connections when unrelated settings save the same preference", async () => {
    preference.applyNetworkProxyPreference(false);
    await preference.waitForNetworkProxyPreference();
    preference.applyNetworkProxyPreference(false);
    await preference.waitForNetworkProxyPreference();
    expect(setProxy).toHaveBeenCalledOnce();
    expect(closeAllConnections).toHaveBeenCalledOnce();
  });

  it("surfaces a failed setting and permits a subsequent retry", async () => {
    setProxy.mockRejectedValueOnce(new Error("proxy update rejected"));
    preference.applyNetworkProxyPreference(true);
    await expect(preference.waitForNetworkProxyPreference()).rejects.toThrow(
      "proxy update rejected"
    );
    expect(closeAllConnections).not.toHaveBeenCalled();
    preference.applyNetworkProxyPreference(true);
    await preference.waitForNetworkProxyPreference();
    expect(setProxy).toHaveBeenCalledTimes(2);
    expect(closeAllConnections).toHaveBeenCalledOnce();
  });

  it("populates Node proxy env from OS system proxy when enabled without shell proxy vars", async () => {
    const saved = {
      HTTP_PROXY: process.env.HTTP_PROXY,
      HTTPS_PROXY: process.env.HTTPS_PROXY,
      http_proxy: process.env.http_proxy,
      https_proxy: process.env.https_proxy,
      ALL_PROXY: process.env.ALL_PROXY,
      all_proxy: process.env.all_proxy,
      SOCKS_PROXY: process.env.SOCKS_PROXY,
      socks_proxy: process.env.socks_proxy,
      NODE_USE_ENV_PROXY: process.env.NODE_USE_ENV_PROXY
    };
    try {
      for (const key of Object.keys(saved)) {
        delete process.env[key];
      }
      vi.resetModules();
      resolveProxy.mockResolvedValue("PROXY 127.0.0.1:17891");
      preference = await import("./network-proxy-preference");

      preference.applyNetworkProxyPreference(true);
      await preference.waitForNetworkProxyPreference();
      expect(process.env.HTTP_PROXY).toBe("http://127.0.0.1:17891");
      expect(process.env.HTTPS_PROXY).toBe("http://127.0.0.1:17891");
      expect(process.env.NODE_USE_ENV_PROXY).toBe("1");

      // The proxy client moved to another port; an unrelated settings save
      // must refresh the env instead of keeping or dropping the old port.
      resolveProxy.mockResolvedValue("PROXY 127.0.0.1:7897");
      preference.applyNetworkProxyPreference(true);
      await preference.waitForNetworkProxyPreference();
      expect(process.env.HTTP_PROXY).toBe("http://127.0.0.1:7897");
      expect(process.env.HTTPS_PROXY).toBe("http://127.0.0.1:7897");
      expect(setProxy).toHaveBeenCalledOnce();

      preference.applyNetworkProxyPreference(false);
      await preference.waitForNetworkProxyPreference();
      expect(process.env.HTTP_PROXY).toBeUndefined();
      expect(process.env.NODE_USE_ENV_PROXY).toBeUndefined();
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
