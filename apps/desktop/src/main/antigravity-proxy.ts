export const ANTIGRAVITY_PROXY_PROBE_URLS = [
  "https://daily-cloudcode-pa.googleapis.com",
  "https://generativelanguage.googleapis.com",
  "https://accounts.google.com"
] as const;

const FALLBACK_PROXY_ENV_KEYS = [
  "HTTPS_PROXY",
  "https_proxy",
  "HTTP_PROXY",
  "http_proxy",
  "ALL_PROXY",
  "all_proxy",
  "SOCKS_PROXY",
  "socks_proxy"
] as const;

export function antigravityProxyUrl(pac: string): string | undefined {
  for (const directive of pac.split(";")) {
    const [rawType, address, extra] = directive.trim().split(/\s+/u);
    const type = rawType?.toUpperCase();
    if (type === "DIRECT") return undefined;
    if (!address || extra) continue;
    const scheme =
      type === "PROXY" || type === "HTTP"
        ? "http"
        : type === "HTTPS"
          ? "https"
          : type === "SOCKS5" || type === "SOCKS"
            ? "socks5h"
            : type === "SOCKS4"
              ? "socks4a"
              : undefined;
    if (!scheme) continue;
    const url = `${scheme}://${address}`;
    try {
      const parsed = new URL(url);
      if (
        parsed.hostname &&
        (!parsed.pathname || parsed.pathname === "/") &&
        !parsed.search &&
        !parsed.hash
      )
        return url;
    } catch {
      continue;
    }
  }
  return undefined;
}

export function envAntigravityProxyUrl(
  env: Record<string, string | undefined> | undefined
): string | undefined {
  if (!env) return undefined;
  const normalized = new Map<string, string>();
  for (const [key, value] of Object.entries(env)) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (!trimmed) continue;
    const lower = key.toLowerCase();
    if (!normalized.has(lower)) normalized.set(lower, trimmed);
  }
  for (const key of FALLBACK_PROXY_ENV_KEYS) {
    const candidate = env[key]?.trim() || normalized.get(key.toLowerCase());
    if (!candidate) continue;
    try {
      const parsed = new URL(candidate);
      if (parsed.hostname) return candidate;
    } catch {
      continue;
    }
  }
  return undefined;
}

export async function resolveAntigravitySystemProxyUrl(
  resolvePac: (url: string) => Promise<string>,
  fallbackEnv?: Record<string, string | undefined>
): Promise<string | undefined> {
  const proxies = await Promise.all(
    ANTIGRAVITY_PROXY_PROBE_URLS.map((url) =>
      resolvePac(url).then(antigravityProxyUrl, () => undefined)
    )
  );
  return proxies.find(Boolean) ?? envAntigravityProxyUrl(fallbackEnv);
}
