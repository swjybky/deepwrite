import { beforeEach, describe, expect, it, vi } from "vitest";

const partitions = new Map<
  string,
  {
    setProxy: ReturnType<typeof vi.fn>;
    resolveProxy: ReturnType<typeof vi.fn>;
    fetch: ReturnType<typeof vi.fn>;
  }
>();

const defaultSession = {
  setProxy: vi.fn(),
  resolveProxy: vi.fn(),
  fetch: vi.fn(),
  closeAllConnections: vi.fn()
};

const fromPartition = vi.fn((partition: string) => {
  let target = partitions.get(partition);
  if (!target) {
    target = {
      setProxy: vi.fn(async () => undefined),
      resolveProxy: vi.fn(async () => "PROXY 127.0.0.1:7890"),
      fetch: vi.fn(async () => new Response("ok"))
    };
    partitions.set(partition, target);
  }
  return target;
});

vi.mock("electron", () => ({
  app: { isReady: () => true },
  session: {
    defaultSession,
    fromPartition
  }
}));

describe("Antigravity dedicated Electron proxy sessions", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    partitions.clear();
  });

  it("resolves OS system proxy via dedicated system partition without touching defaultSession", async () => {
    const { resolveAntigravityProxy } = await import("./antigravity");

    await expect(resolveAntigravityProxy(true)).resolves.toBe(
      "http://127.0.0.1:7890"
    );
    expect(fromPartition).toHaveBeenCalledWith("antigravity-system-proxy");
    const systemSession = partitions.get("antigravity-system-proxy");
    expect(systemSession?.setProxy).toHaveBeenCalledWith({ mode: "system" });
    expect(defaultSession.resolveProxy).not.toHaveBeenCalled();
    expect(defaultSession.setProxy).not.toHaveBeenCalled();
  });

  it("resolves split PAC routes for Pi independently of Google and honors explicit DIRECT", async () => {
    const { resolveAntigravityProxy } = await import("./antigravity");
    const target = fromPartition("antigravity-system-proxy");
    target.resolveProxy.mockImplementation(async (url: string) => {
      if (url === "https://registry.npmjs.org/")
        return "PROXY packages.local:7890";
      if (url === "https://chatgpt.com/") return "DIRECT";
      if (url === "https://api.anthropic.com/")
        return "PROXY anthropic.local:7892";
      if (url === "https://api.deepseek.com/") return "DIRECT";
      return "PROXY google.local:9876";
    });
    await expect(
      resolveAntigravityProxy(true, "https://registry.npmjs.org/")
    ).resolves.toBe("http://packages.local:7890");
    await expect(
      resolveAntigravityProxy(true, "https://chatgpt.com/")
    ).resolves.toBeUndefined();
    await expect(
      resolveAntigravityProxy(true, "https://api.anthropic.com/")
    ).resolves.toBe("http://anthropic.local:7892");
    await expect(
      resolveAntigravityProxy(true, "https://api.deepseek.com/")
    ).resolves.toBeUndefined();
    await expect(
      resolveAntigravityProxy(false, "https://registry.npmjs.org/")
    ).resolves.toBeUndefined();
    expect(target.resolveProxy).toHaveBeenCalledTimes(4);
  });

  it("bounds a stalled Pi PAC lookup and falls back to the launch environment", async () => {
    vi.stubEnv("HTTPS_PROXY", "http://proxy.test:7891");
    try {
      const { resolveAntigravityProxy } = await import("./antigravity");
      const target = fromPartition("antigravity-system-proxy");
      target.resolveProxy.mockImplementation(() => new Promise(() => {}));
      vi.useFakeTimers();
      const pending = resolveAntigravityProxy(true, "https://chatgpt.com/");
      await vi.advanceTimersByTimeAsync(5_000);
      await expect(pending).resolves.toBe("http://proxy.test:7891");
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it("skips OS system proxy resolution when useSystemProxy is false", async () => {
    const { resolveAntigravityProxy } = await import("./antigravity");

    await expect(resolveAntigravityProxy(false)).resolves.toBeUndefined();
    expect(fromPartition).not.toHaveBeenCalled();
    expect(defaultSession.resolveProxy).not.toHaveBeenCalled();
  });

  it("routes fetchAntigravity through system or direct partition independently of defaultSession", async () => {
    const { fetchAntigravity } = await import("./antigravity");

    await fetchAntigravity("https://example.test/manifest.json", {}, true);
    await fetchAntigravity("https://example.test/manifest.json", {}, false);

    const systemSession = partitions.get("antigravity-system-proxy");
    const directSession = partitions.get("antigravity-direct");
    expect(systemSession?.setProxy).toHaveBeenCalledWith({ mode: "system" });
    expect(systemSession?.fetch).toHaveBeenCalledWith(
      "https://example.test/manifest.json",
      { credentials: "omit" }
    );
    expect(directSession?.setProxy).toHaveBeenCalledWith({ mode: "direct" });
    expect(directSession?.fetch).toHaveBeenCalledWith(
      "https://example.test/manifest.json",
      { credentials: "omit" }
    );
    expect(defaultSession.fetch).not.toHaveBeenCalled();
  });
});
