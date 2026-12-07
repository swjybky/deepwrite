import { session, type Session } from "electron";
import { BlockList, isIP } from "node:net";
import { getCapturedNodeHttpProxyEnv } from "./network-proxy-preference";

const PAC_SCHEMES: Record<string, string> = {
  PROXY: "http",
  HTTP: "http",
  HTTPS: "https",
  SOCKS: "socks4",
  SOCKS4: "socks4",
  SOCKS4A: "socks4a",
  SOCKS5: "socks5h"
};
const PROXY_SCHEMES = new Set([
  "http:",
  "https:",
  "socks:",
  "socks4:",
  "socks4a:",
  "socks5:",
  "socks5h:"
]);

let systemSession: Promise<Session> | undefined;

function getSystemSession(): Promise<Session> {
  if (!systemSession) {
    const pending = (async () => {
      // The legacy HTTP env probe must not gate target-specific WS routing.
      const target = session.fromPartition("official-agent-system-proxy");
      await target.setProxy({ mode: "system" });
      return target;
    })();
    systemSession = pending;
    void pending.catch(() => {
      if (systemSession === pending) systemSession = undefined;
    });
  }
  return systemSession;
}

function parseProxyUrl(
  value: string,
  defaultScheme: string,
  allowCredentials: boolean
): string {
  if (/[\r\n]/u.test(value)) throw new Error("Invalid proxy URL.");
  const url = new URL(
    value.includes("://") ? value : `${defaultScheme}://${value}`
  );
  if (
    !PROXY_SCHEMES.has(url.protocol) ||
    !url.hostname ||
    (url.pathname && url.pathname !== "/") ||
    url.search ||
    url.hash ||
    (!allowCredentials && (url.username || url.password))
  ) {
    throw new Error("Invalid proxy URL.");
  }
  return url.href;
}

function parsePacRoutes(pac: string): string[] {
  const directives = pac
    .split(";")
    .map((item) => item.trim())
    .filter(Boolean);
  if (!directives.length) {
    throw new Error("System proxy resolution returned no proxy routes.");
  }

  return directives.map((directive, index) => {
    if (directive.toUpperCase() === "DIRECT") return "DIRECT";

    const [type, address, extra] = directive.split(/\s+/u);
    const scheme = type && PAC_SCHEMES[type.toUpperCase()];
    if (scheme && address && !extra && !address.includes("://")) {
      try {
        return parseProxyUrl(address, scheme, false);
      } catch {
        // Do not include raw PAC values; a malformed value might contain secrets.
      }
    }
    throw new Error(
      `Unsupported or malformed system proxy route at position ${index + 1}.`
    );
  });
}

function unbracket(host: string): string {
  return host.replace(/^\[(.*)\]$/u, "$1");
}

function matchesNoProxy(url: URL, noProxy: string): boolean {
  const host = unbracket(url.hostname).toLowerCase();
  const port = url.port || (url.protocol === "wss:" ? "443" : "80");
  return noProxy
    .split(/[\s,]+/u)
    .filter(Boolean)
    .some((raw) => {
      const rule = raw.toLowerCase();
      if (rule === "*") return true;

      // CIDR matching only applies to a literal target IP. DNS stays with
      // the selected route, especially SOCKS5 remote resolution.
      if (rule.includes("/")) {
        const [network, prefix, extra] = rule.split("/");
        if (!network || !prefix || extra || !/^\d+$/u.test(prefix))
          return false;
        const address = unbracket(network);
        const family = isIP(address);
        if (!family || isIP(host) !== family) return false;
        const type = family === 4 ? "ipv4" : "ipv6";
        try {
          const block = new BlockList();
          block.addSubnet(address, Number(prefix), type);
          return block.check(host, type);
        } catch {
          return false;
        }
      }

      // Support the IPv4 start-end form accepted by Node's HTTP proxy.
      if (isIP(host) === 4 && rule.includes("-")) {
        const [start, end, extra] = rule.split("-");
        if (start && end && !extra && isIP(start) === 4 && isIP(end) === 4) {
          try {
            const block = new BlockList();
            block.addRange(start, end);
            return block.check(host);
          } catch {
            return false;
          }
        }
      }

      const bracketed = /^\[([^\]]+)\](?::(\d+))?$/u.exec(rule);
      const hostnameAndPort = /^([^:]+):(\d+)$/u.exec(rule);
      const targetHost = bracketed?.[1] ?? hostnameAndPort?.[1] ?? rule;
      const targetPort = bracketed?.[2] ?? hostnameAndPort?.[2];
      if (targetPort && targetPort !== port) return false;
      if (host === targetHost) return true;
      const family = isIP(host);
      if (family) {
        if (family !== isIP(targetHost)) return false;
        const block = new BlockList();
        const type = family === 4 ? "ipv4" : "ipv6";
        block.addAddress(targetHost, type);
        return block.check(host, type);
      }
      // Match the Node HTTP convention: bare host is exact, .domain also
      // includes its apex, and *.domain only matches its subdomains.
      if (targetHost.startsWith("*."))
        return host.endsWith(targetHost.slice(1));
      if (targetHost.startsWith(".")) {
        return host === targetHost.slice(1) || host.endsWith(targetHost);
      }
      return false;
    });
}

function resolveEnvRoute(url: URL): string | undefined {
  // Never read the current HTTP/SOCKS env: the generic Node startup helper
  // may have injected a proxy resolved for example.com, not this target.
  const captured = getCapturedNodeHttpProxyEnv();
  const env = (name: string) => {
    const values: Record<string, string | undefined> = captured;
    return values[name.toLowerCase()]?.trim() || values[name]?.trim();
  };
  const keys =
    url.protocol === "wss:"
      ? ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "SOCKS_PROXY"]
      : ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "SOCKS_PROXY"];
  for (const key of keys) {
    const configured = env(key);
    if (!configured) continue;
    const noProxy = process.env.no_proxy || process.env.NO_PROXY || "";
    if (matchesNoProxy(url, noProxy)) return "DIRECT";
    try {
      return parseProxyUrl(
        configured,
        key === "SOCKS_PROXY" ? "socks5h" : "http",
        true
      );
    } catch {
      throw new Error(`Invalid or unsupported ${key} configuration.`);
    }
  }
  return undefined;
}

function safeResolutionError(error: unknown): Error {
  const code = (error as { code?: unknown } | null)?.code;
  // Chromium/Node network error codes are useful without logging the
  // error message, which may contain the target URL or credentials.
  const candidate =
    typeof code === "string"
      ? code
      : error instanceof Error
        ? /\bERR_[A-Z0-9_]+\b/u.exec(error.message)?.[0]
        : undefined;
  const detail =
    candidate && /^(?:ERR_[A-Z0-9_]+|E[A-Z0-9_]+)$/u.test(candidate)
      ? ` (${candidate})`
      : "";
  return new Error(`System proxy resolution failed${detail}.`);
}

export async function resolveOfficialAgentProxy(
  wsUrl: string,
  useNetworkProxy: boolean
): Promise<string[]> {
  let url: URL;
  try {
    url = new URL(wsUrl);
    if (!["ws:", "wss:"].includes(url.protocol)) throw new Error();
  } catch {
    throw new Error("Invalid Official Agent WebSocket URL.");
  }
  if (!useNetworkProxy) return ["DIRECT"];

  const envRoute = resolveEnvRoute(url);
  if (envRoute) return [envRoute];

  // Chromium resolves system/PAC policy for the actual WebSocket target on
  // every call. A returned DIRECT is authoritative, not a discovery failure.
  let pac: string;
  try {
    const target = await getSystemSession();
    pac = await target.resolveProxy(wsUrl);
  } catch (error) {
    throw safeResolutionError(error);
  }
  return parsePacRoutes(pac);
}
