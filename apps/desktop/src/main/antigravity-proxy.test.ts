import { describe, expect, it, vi } from "vitest";
import {
  ANTIGRAVITY_PROXY_PROBE_URLS,
  antigravityProxyUrl,
  envAntigravityProxyUrl,
  resolveAntigravitySystemProxyUrl
} from "./antigravity-proxy";

describe("Antigravity system proxy", () => {
  it.each([
    ["PROXY 127.0.0.1:17891; DIRECT", "http://127.0.0.1:17891"],
    ["HTTP 127.0.0.1:7890", "http://127.0.0.1:7890"],
    ["proxy 127.0.0.1:7890", "http://127.0.0.1:7890"],
    ["HTTPS [::1]:8080", "https://[::1]:8080"],
    [
      "SOCKS5 user:fake%3Apass@proxy.example:1080",
      "socks5h://user:fake%3Apass@proxy.example:1080"
    ],
    ["SOCKS proxy.example:1080", "socks5h://proxy.example:1080"],
    ["SOCKS4 proxy.example:1080", "socks4a://proxy.example:1080"],
    [
      "BROKEN; PROXY invalid:port; HTTPS proxy.example:8080",
      "https://proxy.example:8080"
    ],
    ["DIRECT; PROXY proxy.example:8080", undefined],
    ["", undefined]
  ])("converts %s", (pac, expected) => {
    expect(antigravityProxyUrl(pac)).toBe(expected);
  });

  it("reads fallback proxy URLs from captured environment variables case-insensitively", () => {
    expect(
      envAntigravityProxyUrl({
        Https_Proxy: "http://127.0.0.1:7890",
        HTTP_PROXY: "http://127.0.0.1:7891"
      })
    ).toBe("http://127.0.0.1:7890");
    expect(
      envAntigravityProxyUrl({
        HTTPS_PROXY: "not-a-url",
        all_proxy: "socks5h://127.0.0.1:7891"
      })
    ).toBe("socks5h://127.0.0.1:7891");
    expect(envAntigravityProxyUrl({ HTTPS_PROXY: "   " })).toBeUndefined();
    expect(envAntigravityProxyUrl(undefined)).toBeUndefined();
  });

  it("probes Google endpoints in priority order and prefers the OS proxy over captured env", async () => {
    const resolvePac = vi.fn(async (url: string) =>
      url === "https://accounts.google.com" ? "PROXY 127.0.0.1:7897" : "DIRECT"
    );
    await expect(
      resolveAntigravitySystemProxyUrl(resolvePac, {
        HTTPS_PROXY: "http://127.0.0.1:7890"
      })
    ).resolves.toBe("http://127.0.0.1:7897");
    expect(resolvePac.mock.calls.map(([url]) => url)).toEqual([
      ...ANTIGRAVITY_PROXY_PROBE_URLS
    ]);
  });

  it("goes direct instead of a stale env port when the OS explicitly answers DIRECT", async () => {
    await expect(
      resolveAntigravitySystemProxyUrl(async () => "DIRECT", {
        HTTPS_PROXY: "http://127.0.0.1:7890"
      })
    ).resolves.toBeUndefined();
  });

  it("falls back to captured env only when the OS proxy cannot be queried", async () => {
    const env = { HTTPS_PROXY: "http://fallback.example:8080" };
    await expect(
      resolveAntigravitySystemProxyUrl(async () => "", env)
    ).resolves.toBe("http://fallback.example:8080");
    await expect(
      resolveAntigravitySystemProxyUrl(async () => {
        throw new Error("session unavailable");
      }, env)
    ).resolves.toBe("http://fallback.example:8080");
    await expect(
      resolveAntigravitySystemProxyUrl(async () => "", {})
    ).resolves.toBeUndefined();
  });
});
