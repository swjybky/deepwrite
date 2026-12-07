import { Agent as HttpAgent } from "node:http";
import { Agent as HttpsAgent } from "node:https";
import { checkServerIdentity, type PeerCertificate } from "node:tls";
import { HttpsProxyAgent } from "https-proxy-agent";
import { SocksProxyAgent } from "socks-proxy-agent";
import WebSocket from "ws";
import { OFFICIAL_AGENT_CONNECT_TIMEOUT_MS } from "@deepwrite/contracts";
import { redactOfficialAgentDiagnostic } from "../official-agent-diagnostic";
export { redactOfficialAgentDiagnostic } from "../official-agent-diagnostic";

export type OfficialAgentProxyResolver = (wsUrl: string) => Promise<string[]>;

export class OfficialAgentTransportError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "OfficialAgentTransportError";
  }
}

function routeLabel(route: string): string {
  if (route === "DIRECT") return "DIRECT";
  try {
    const url = new URL(route);
    return `${url.protocol}//${url.host}`;
  } catch {
    return "proxy";
  }
}

function errorParts(error: unknown): { codes: string[]; message: string } {
  if (!(error instanceof Error)) return { codes: [], message: String(error) };
  const ownCode = (error as NodeJS.ErrnoException).code;
  const nested = [
    ...(error instanceof AggregateError ? error.errors : []),
    ...(error.cause ? [error.cause] : [])
  ].map(errorParts);
  const codes = [
    ...new Set([
      ...(typeof ownCode === "string" ? [ownCode] : []),
      ...nested.flatMap((part) => part.codes)
    ])
  ];
  const message = [
    ...new Set([error.message, ...nested.map((part) => part.message)])
  ]
    .filter(Boolean)
    .join("; ");
  return { codes, message };
}

export function classifyOfficialAgentConnectError(
  error: unknown,
  route: string,
  secrets: readonly string[] = [],
  proxyStatus?: number
): OfficialAgentTransportError {
  const { codes, message } = errorParts(error);
  let code = "tcp_error";
  if (proxyStatus !== undefined && proxyStatus !== 200) code = "proxy_error";
  else if (codes.some((value) => /^(?:ENOTFOUND|EAI_)/u.test(value)))
    code = "dns_error";
  else if (
    codes.some((value) =>
      /^(?:ERR_(?:TLS|SSL)_|CERT_|UNABLE_TO_|SELF_SIGNED_CERT|DEPTH_ZERO_SELF_SIGNED_CERT|HOSTNAME_MISMATCH)/u.test(
        value
      )
    )
  )
    code = "tls_error";
  else if (/timed out|ETIMEDOUT/iu.test(message) || codes.includes("ETIMEDOUT"))
    code = "connect_timeout";
  else if (
    /unexpected server response|invalid (?:upgrade|sec-websocket|url)|unexpected redirect/iu.test(
      message
    )
  )
    code = "upgrade_error";
  else if (route !== "DIRECT") code = "proxy_error";
  const detail =
    proxyStatus !== undefined && proxyStatus !== 200
      ? `Proxy CONNECT returned HTTP ${proxyStatus}`
      : [...codes, message].filter(Boolean).join(": ");
  return new OfficialAgentTransportError(
    code,
    `${routeLabel(route)}: ${redactOfficialAgentDiagnostic(detail, [...secrets, ...(route === "DIRECT" ? [] : [route])]) || "Connection failed."}`
  );
}

function createRouteAgent(
  route: string,
  wsUrl: string,
  timeout: number,
  signal: AbortSignal
): HttpAgent {
  if (route === "DIRECT") {
    const Agent = wsUrl.startsWith("wss:") ? HttpsAgent : HttpAgent;
    // Never let NODE_USE_ENV_PROXY or a modified global Agent override DIRECT.
    return new Agent({ autoSelectFamily: true, proxyEnv: {} });
  }
  const proxy = new URL(route);
  if (proxy.protocol === "http:" || proxy.protocol === "https:") {
    // Keep auth out of the agent's printable proxy URL (including debug logs).
    const auth =
      proxy.username || proxy.password
        ? Buffer.from(
            `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`
          ).toString("base64")
        : undefined;
    proxy.username = "";
    proxy.password = "";
    return new HttpsProxyAgent(proxy, {
      autoSelectFamily: true,
      signal,
      ...(auth ? { headers: { "Proxy-Authorization": `Basic ${auth}` } } : {})
    });
  }
  if (
    SocksProxyAgent.protocols.some(
      (protocol) => proxy.protocol === `${protocol}:`
    )
  ) {
    const agent = new SocksProxyAgent(proxy, {
      timeout,
      socketOptions: { autoSelectFamily: true, signal }
    });
    if (proxy.hostname.startsWith("["))
      agent.proxy.host = proxy.hostname.slice(1, -1);
    return agent;
  }
  throw new OfficialAgentTransportError(
    "proxy_error",
    "Unsupported proxy protocol."
  );
}

function openRoute(
  wsUrl: string,
  route: string,
  timeout: number,
  signal: AbortSignal,
  secrets: readonly string[]
): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const finishSignal = AbortSignal.any([signal, controller.signal]);
    let agent: HttpAgent;
    let socket: WebSocket;
    let proxyStatus: number | undefined;
    try {
      finishSignal.throwIfAborted();
      agent = createRouteAgent(route, wsUrl, timeout, finishSignal);
      agent.on("proxyConnect", (response: { statusCode: number }) => {
        proxyStatus = response.statusCode;
      });
      const target = new URL(wsUrl);
      const targetHost = target.hostname.replace(/^\[|\]$/gu, "");
      const options = {
        agent,
        followRedirects: false,
        handshakeTimeout: timeout,
        // A CONNECT/SOCKS tunnel wraps an existing socket. Node may otherwise
        // validate an IP destination as localhost when the agent removes host
        // from its TLS options (SNI must not be an IP address).
        ...(target.protocol === "wss:"
          ? {
              checkServerIdentity: (
                _hostname: string,
                certificate: PeerCertificate
              ) => checkServerIdentity(targetHost, certificate)
            }
          : {})
      };
      socket = new WebSocket(wsUrl, options);
    } catch (error) {
      reject(
        classifyOfficialAgentConnectError(error, route, secrets, proxyStatus)
      );
      return;
    }

    const finishReject = (error: unknown) => {
      cleanup();
      controller.abort();
      socket.terminate();
      agent.destroy();
      reject(
        classifyOfficialAgentConnectError(error, route, secrets, proxyStatus)
      );
    };
    const onAbort = () => finishReject(new Error("Connection cancelled."));
    const onError = (error: Error) => finishReject(error);
    const onClose = (code: number) =>
      finishReject(
        new Error(`WebSocket closed before Upgrade (code ${code}).`)
      );
    const onOpen = () => {
      cleanup();
      socket.once("close", () => agent.destroy());
      resolve(socket);
    };
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      socket.off("open", onOpen);
      socket.off("error", onError);
      socket.off("close", onClose);
    };
    const timer = setTimeout(
      () => finishReject(new Error("WebSocket handshake has timed out.")),
      timeout
    );
    // terminate() on an in-flight Upgrade emits an error; its diagnostic has
    // already been captured here. Also cover the hand-off to auth listeners.
    socket.on("error", () => undefined);
    socket.once("open", onOpen);
    socket.once("error", onError);
    socket.once("close", onClose);
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

/** PAC's ordered list is the only source of fallback routes. */
export async function openOfficialAgentSocket(
  wsUrl: string,
  routes: readonly string[],
  signal: AbortSignal,
  secrets: readonly string[],
  timeoutMs = OFFICIAL_AGENT_CONNECT_TIMEOUT_MS
): Promise<WebSocket> {
  if (!routes.length) {
    throw new OfficialAgentTransportError(
      "proxy_resolution_failed",
      "No permitted proxy route."
    );
  }
  const deadline = performance.now() + timeoutMs;
  const errors: OfficialAgentTransportError[] = [];
  for (const [index, route] of routes.entries()) {
    if (signal.aborted)
      throw new OfficialAgentTransportError("closed", "Connection cancelled.");
    const remaining = Math.floor(deadline - performance.now());
    if (remaining <= 0) break;
    try {
      // A hung first route must leave time to try the explicitly allowed others.
      const budget = Math.max(
        1,
        Math.floor(remaining / (routes.length - index))
      );
      return await openRoute(wsUrl, route, budget, signal, secrets);
    } catch (error) {
      if (!(error instanceof OfficialAgentTransportError)) throw error;
      errors.push(error);
    }
  }
  if (signal.aborted)
    throw new OfficialAgentTransportError("closed", "Connection cancelled.");
  const last = errors.at(-1);
  throw new OfficialAgentTransportError(
    last?.code ?? "connect_timeout",
    errors.map((error) => error.message).join("; ") ||
      "WebSocket connection timed out."
  );
}
