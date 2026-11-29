import { describe, expect, it } from "vitest";
import { antigravityProxyUrl } from "./antigravity-proxy";

describe("Antigravity system proxy", () => {
  it.each([
    ["PROXY 127.0.0.1:17891; DIRECT", "http://127.0.0.1:17891"],
    ["HTTPS [::1]:8080", "https://[::1]:8080"],
    [
      "SOCKS5 user:fake%3Apass@proxy.example:1080",
      "socks5h://user:fake%3Apass@proxy.example:1080"
    ],
    ["SOCKS proxy.example:1080", "socks5h://proxy.example:1080"],
    [
      "BROKEN; PROXY invalid:port; HTTPS proxy.example:8080",
      "https://proxy.example:8080"
    ],
    ["DIRECT; PROXY proxy.example:8080", undefined],
    ["", undefined]
  ])("converts %s", (pac, expected) => {
    expect(antigravityProxyUrl(pac)).toBe(expected);
  });
});
