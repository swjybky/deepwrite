export function antigravityProxyUrl(pac: string): string | undefined {
  for (const directive of pac.split(";")) {
    const [type, address, extra] = directive.trim().split(/\s+/u);
    if (type === "DIRECT") return undefined;
    if (!address || extra) continue;
    const scheme =
      type === "PROXY"
        ? "http"
        : type === "HTTPS"
          ? "https"
          : type === "SOCKS5" || type === "SOCKS"
            ? "socks5h"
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
