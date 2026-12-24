import {
  createServer as createHttpServer,
  setGlobalProxyFromEnv,
  type Server
} from "node:http";
import { getDefaultResultOrder, setDefaultResultOrder } from "node:dns";
import { createServer as createHttpsServer } from "node:https";
import {
  createServer as createTcpServer,
  connect,
  type Socket
} from "node:net";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import type { AddressInfo } from "node:net";
import WebSocket, { WebSocketServer } from "ws";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  closeOfficialAgentConnections,
  OfficialAgentWsClient,
  pingOfficialAgent
} from "./official-agent-ws";
import {
  classifyOfficialAgentConnectError,
  redactOfficialAgentDiagnostic
} from "./official-agent-ws-transport";

vi.mock("@deepwrite/contracts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@deepwrite/contracts")>()),
  OFFICIAL_AGENT_CONNECT_TIMEOUT_MS: 500,
  OFFICIAL_AGENT_AUTH_TIMEOUT_MS: 500,
  OFFICIAL_AGENT_PING_TIMEOUT_MS: 500,
  OFFICIAL_AGENT_PROXY_RESOLVE_TIMEOUT_MS: 500
}));

// Test-only self-signed loopback certificate and corresponding private key.
const loopbackCert = `
-----BEGIN CERTIFICATE-----
MIICMTCCAdegAwIBAgIBATAKBggqhkjOPQQDAjAUMRIwEAYDVQQDDAkxMjcuMC4w
LjEwIBcNMjAwMTAxMDAwMDAwWhgPMjEyNjAxMDEwMDAwMDBaMBQxEjAQBgNVBAMM
CTEyNy4wLjAuMTCCAUswggEDBgcqhkjOPQIBMIH3AgEBMCwGByqGSM49AQECIQD/
////AAAAAQAAAAAAAAAAAAAAAP///////////////zBbBCD/////AAAAAQAAAAAA
AAAAAAAAAP///////////////AQgWsY12Ko6k+ez671VdpiGvGUdBrDMU7D2O848
PifSYEsDFQDEnTYIhucEk2pmeOETnSa3gZ9+kARBBGsX0fLhLEJH+Lzm5WOkQPJ3
A32BLeszoPShOUXYmMKWT+NC4v4af5uO5+tKfA+eFivOM1drMV7Oy7ZAaDe/UfUC
IQD/////AAAAAP//////////vOb6racXnoTzucrC/GMlUQIBAQNCAAR3XtLmmooB
c58ZW8M6oRmr4CnQxSsM7FHokhoWeoH2q9z+glqFiKLSBxTHBZOUPtuVioQUBxgo
33getsTGA+wNoyQwIjAPBgNVHREECDAGhwR/AAABMA8GA1UdEwEB/wQFMAMBAf8w
CgYIKoZIzj0EAwIDSAAwRQIhALa1/UTrJ/1ozWPAdjLBf97HW7nBMSNcQ8mg2NHN
idksAiAhnJJ0VEUp2uYxmmoLUnfNpO+VH/fpAdIFEL4OD6tHtw==
-----END CERTIFICATE-----
`;
const loopbackKey = `
-----BEGIN PRIVATE KEY-----
MIIBeQIBADCCAQMGByqGSM49AgEwgfcCAQEwLAYHKoZIzj0BAQIhAP////8AAAAB
AAAAAAAAAAAAAAAA////////////////MFsEIP////8AAAABAAAAAAAAAAAAAAAA
///////////////8BCBaxjXYqjqT57PrvVV2mIa8ZR0GsMxTsPY7zjw+J9JgSwMV
AMSdNgiG5wSTamZ44ROdJreBn36QBEEEaxfR8uEsQkf4vOblY6RA8ncDfYEt6zOg
9KE5RdiYwpZP40Li/hp/m47n60p8D54WK84zV2sxXs7LtkBoN79R9QIhAP////8A
AAAA//////////+85vqtpxeehPO5ysL8YyVRAgEBBG0wawIBAQQg1nbtYzX16IiM
VC1bnp5N7r1GhbsVGyutaWwT53dxPBGhRANCAAR3XtLmmooBc58ZW8M6oRmr4CnQ
xSsM7FHokhoWeoH2q9z+glqFiKLSBxTHBZOUPtuVioQUBxgo33getsTGA+wN
-----END PRIVATE KEY-----
`;

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  await closeOfficialAgentConnections();
  for (const cleanup of cleanups.reverse()) await cleanup();
  cleanups.length = 0;
  vi.unstubAllEnvs();
});

async function listen(
  server: Server | ReturnType<typeof createTcpServer>
): Promise<number> {
  const sockets = new Set<Socket>();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("error", () => undefined);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return (server.address() as AddressInfo).port;
}

interface GatewayOptions {
  secure?: boolean;
  upgradeDelay?: number;
  authDelay?: number | null;
  pingOp?: "pong" | "catalog.ok" | null;
  authError?: { code: string; message: string };
  heartbeatIntervalMs?: number;
}
async function gateway(options: GatewayOptions = {}) {
  const server = options.secure
    ? createHttpsServer(
        { cert: loopbackCert, key: loopbackKey },
        (_request, response) => response.writeHead(403).end()
      )
    : createHttpServer((_request, response) => response.writeHead(403).end());
  const wsServer = new WebSocketServer({ noServer: true });
  const frames: Array<Record<string, unknown>> = [];
  let connections = 0;
  let closes = 0;
  server.on("upgrade", (request, socket, head) => {
    const upgrade = () => {
      if (!socket.destroyed)
        wsServer.handleUpgrade(request, socket, head, (ws) => {
          wsServer.emit("connection", ws, request);
        });
    };
    if (options.upgradeDelay) setTimeout(upgrade, options.upgradeDelay);
    else upgrade();
  });
  wsServer.on("connection", (ws) => {
    connections++;
    ws.on("close", () => closes++);
    ws.on("message", (data) => {
      const frame = JSON.parse(data.toString()) as Record<string, unknown>;
      frames.push(frame);
      const reply = (op: string, payload: object) => {
        if (ws.readyState === WebSocket.OPEN)
          ws.send(
            JSON.stringify({
              v: 1,
              ch: "ctrl",
              id: frame.id,
              op,
              payload
            })
          );
      };
      if (frame.op === "auth") {
        if (options.authDelay === null) return;
        const auth = () =>
          options.authError
            ? reply("auth.error", options.authError)
            : reply("auth.ok", {
                tenantId: "tenant",
                heartbeatIntervalMs: options.heartbeatIntervalMs ?? 15_000
              });
        if (options.authDelay) setTimeout(auth, options.authDelay);
        else auth();
      } else if (frame.op === "ping" && options.pingOp !== null) {
        reply(options.pingOp ?? "pong", {});
      }
    });
  });
  const port = await listen(server);
  cleanups.push(() => {
    for (const ws of wsServer.clients) ws.terminate();
    wsServer.close();
  });
  return {
    port,
    wsUrl: `${options.secure ? "wss" : "ws"}://127.0.0.1:${port}/agent`,
    frames,
    get connections() {
      return connections;
    },
    get closes() {
      return closes;
    }
  };
}

function clientOptions(
  wsUrl: string,
  resolveProxy?: (url: string) => Promise<string[]>
) {
  return {
    hostId: "node",
    wsUrl,
    token: "private-session-ticket",
    tokenExpiresAt: new Date(Date.now() + 900_000).toISOString(),
    resolveProxy
  };
}

function client(
  wsUrl: string,
  resolveProxy?: (url: string) => Promise<string[]>
) {
  const instance = new OfficialAgentWsClient(
    clientOptions(wsUrl, resolveProxy)
  );
  cleanups.push(() => instance.close());
  return instance;
}

async function connectProxy(targetPort: number, secure = false, status = 200) {
  const server = secure
    ? createHttpsServer({ cert: loopbackCert, key: loopbackKey })
    : createHttpServer();
  const requests: Array<{
    target: string | undefined;
    authorization: string | undefined;
  }> = [];
  server.on("connect", (request, socket, head) => {
    requests.push({
      target: request.url,
      authorization: request.headers["proxy-authorization"]
    });
    if (status !== 200) {
      socket.end(
        `HTTP/1.1 ${status} Proxy rejected\r\nContent-Length: 0\r\n\r\n`
      );
      return;
    }
    const upstream = connect(targetPort, "127.0.0.1", () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("close", () => upstream.destroy());
  });
  const port = await listen(server);
  return { url: `${secure ? "https" : "http"}://127.0.0.1:${port}`, requests };
}

async function socks5Proxy(targetPort: number) {
  const destinations: string[] = [];
  const server = createTcpServer((socket) => {
    let state: "greeting" | "connect" = "greeting";
    let buffer = Buffer.alloc(0);
    socket.on("data", function onData(data: Buffer) {
      buffer = Buffer.concat([buffer, data]);
      if (state === "greeting") {
        const methodCount = buffer[1];
        if (methodCount === undefined || buffer.length < 2 + methodCount)
          return;
        expect(buffer[0]).toBe(5);
        buffer = buffer.subarray(2 + methodCount);
        socket.write(Buffer.from([5, 0]));
        state = "connect";
      }
      if (state === "connect") {
        if (buffer.length < 5) return;
        const length = buffer[4]!;
        if (buffer.length < 7 + length) return;
        expect(buffer.subarray(0, 4)).toEqual(Buffer.from([5, 1, 0, 3]));
        destinations.push(buffer.subarray(5, 5 + length).toString());
        const trailing = buffer.subarray(7 + length);
        socket.off("data", onData);
        const upstream = connect(targetPort, "127.0.0.1", () => {
          socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
          if (trailing.length) upstream.write(trailing);
          socket.pipe(upstream).pipe(socket);
        });
        upstream.on("error", () => socket.destroy());
        socket.on("close", () => upstream.destroy());
      }
    });
  });
  const port = await listen(server);
  return { url: `socks5h://127.0.0.1:${port}`, destinations };
}

describe("Official Agent WebSocket network transport", () => {
  it("uses explicit DIRECT and a single policy resolution for connection test", async () => {
    const agent = await gateway();
    vi.stubEnv("HTTP_PROXY", "http://127.0.0.1:1");
    vi.stubEnv("ALL_PROXY", "socks5h://127.0.0.1:1");
    vi.stubEnv("NODE_USE_ENV_PROXY", "1");
    if (typeof setGlobalProxyFromEnv === "function") {
      cleanups.push(
        setGlobalProxyFromEnv({
          HTTP_PROXY: "http://127.0.0.1:1",
          NO_PROXY: ""
        })
      );
    }
    const order = getDefaultResultOrder();
    setDefaultResultOrder("ipv6first");
    cleanups.push(() => setDefaultResultOrder(order));
    // The fixture only listens on IPv4. If localhost resolves to ::1 first,
    // the connection must still reach the IPv4 listener.
    const wsUrl = `ws://localhost:${agent.port}/agent`;
    const resolveProxy = vi.fn(async () => ["DIRECT"]);
    await expect(
      pingOfficialAgent(clientOptions(wsUrl, resolveProxy))
    ).resolves.toMatchObject({ ok: true });
    expect(resolveProxy).toHaveBeenCalledExactlyOnceWith(wsUrl);
    expect(agent.connections).toBe(1);
  });

  it("uses HTTP CONNECT with proxy credentials for the actual node hostname", async () => {
    const agent = await gateway();
    const proxy = await connectProxy(agent.port);
    const wsUrl = `ws://gateway.invalid:${agent.port}/agent`;
    const proxyUrl = new URL(proxy.url);
    proxyUrl.username = "proxy-user";
    proxyUrl.password = "proxy-pass";
    await expect(
      client(wsUrl, async () => [proxyUrl.href]).testPing()
    ).resolves.toMatchObject({ auth: { tenantId: "tenant" } });
    expect(proxy.requests).toEqual([
      {
        target: `gateway.invalid:${agent.port}`,
        authorization: `Basic ${Buffer.from("proxy-user:proxy-pass").toString("base64")}`
      }
    ]);
  });

  it("uses HTTPS CONNECT, validates proxy TLS, and connects with a trusted test CA", async () => {
    const agent = await gateway();
    const proxy = await connectProxy(agent.port, true);
    await expect(
      client(agent.wsUrl, async () => [proxy.url]).testPing()
    ).rejects.toMatchObject({ code: "tls_error" });
    const original = getCACertificates("default");
    setDefaultCACertificates([...original, loopbackCert]);
    cleanups.push(() => setDefaultCACertificates(original));
    await expect(
      client(agent.wsUrl, async () => [proxy.url]).testPing()
    ).resolves.toMatchObject({ auth: { tenantId: "tenant" } });
    expect(proxy.requests).toHaveLength(1);
  });

  it("validates the WSS target certificate directly and through HTTP and HTTPS tunnels", async () => {
    const agent = await gateway({ secure: true });
    const httpProxy = await connectProxy(agent.port);
    const httpsProxy = await connectProxy(agent.port, true);
    for (const route of ["DIRECT", httpProxy.url]) {
      await expect(
        client(agent.wsUrl, async () => [route]).testPing()
      ).rejects.toMatchObject({ code: "tls_error" });
    }
    expect(agent.connections).toBe(0);
    const original = getCACertificates("default");
    setDefaultCACertificates([...original, loopbackCert]);
    cleanups.push(() => setDefaultCACertificates(original));
    for (const route of ["DIRECT", httpProxy.url, httpsProxy.url]) {
      await expect(
        client(agent.wsUrl, async () => [route]).testPing()
      ).resolves.toMatchObject({ auth: { tenantId: "tenant" } });
    }
    expect(agent.connections).toBe(3);
    expect(httpProxy.requests).toHaveLength(2);
    expect(httpsProxy.requests).toHaveLength(1);
    await expect(
      client(`wss://localhost:${agent.port}/agent`, async () => [
        httpProxy.url
      ]).testPing()
    ).rejects.toMatchObject({
      code: "tls_error",
      message: expect.stringContaining("ERR_TLS_CERT_ALTNAME_INVALID")
    });
    expect(agent.connections).toBe(3);
  });

  it("uses SOCKS5 remote DNS instead of looking up the target locally", async () => {
    const agent = await gateway();
    const proxy = await socks5Proxy(agent.port);
    await expect(
      client(`ws://gateway.invalid:${agent.port}/agent`, async () => [
        proxy.url
      ]).testPing()
    ).resolves.toMatchObject({ auth: { tenantId: "tenant" } });
    expect(proxy.destinations).toEqual(["gateway.invalid"]);
  });

  it("reports proxy refusal without a silent direct fallback; honors explicit PAC fallback", async () => {
    const agent = await gateway();
    const proxy = await connectProxy(agent.port, false, 407);
    await expect(
      client(agent.wsUrl, async () => [proxy.url]).testPing()
    ).rejects.toMatchObject({
      code: "proxy_error",
      message: expect.stringContaining("HTTP 407")
    });
    expect(agent.connections).toBe(0);
    await expect(
      client(agent.wsUrl, async () => [proxy.url, "DIRECT"]).testPing()
    ).resolves.toMatchObject({ auth: { tenantId: "tenant" } });
    expect(agent.connections).toBe(1);
  });

  it("reconnects the pooled client on policy change and reattaches existing runs", async () => {
    const agent = await gateway();
    const proxy = await connectProxy(agent.port);
    let routes = ["DIRECT"];
    const instance = client(agent.wsUrl, async () => routes);
    await instance.testPing();
    const handler = vi.fn();
    instance.registerRun("active-run", handler);
    routes = [proxy.url];
    await instance.testPing();
    expect(agent.connections).toBe(2);
    expect(proxy.requests).toHaveLength(1);
    expect(agent.frames).toContainEqual(
      expect.objectContaining({ ch: "run", op: "attach", runId: "active-run" })
    );
    expect(handler).not.toHaveBeenCalled();
    await instance.testPing();
    expect(agent.connections).toBe(2);
    routes = [];
    await expect(instance.testPing()).rejects.toMatchObject({
      code: "proxy_resolution_failed"
    });
    await vi.waitFor(() => expect(agent.closes).toBe(2));
    expect(instance.isClosed()).toBe(false);
  });

  it("detects proxy address changes through the idle connection heartbeat", async () => {
    const agent = await gateway({ heartbeatIntervalMs: 25 });
    const first = await connectProxy(agent.port);
    const second = await connectProxy(agent.port);
    let routes = [first.url];
    const instance = client(agent.wsUrl, async () => routes);
    await instance.testPing();
    routes = [second.url];
    // The proxy sees CONNECT before the tunnel reaches the gateway.
    await vi.waitFor(() => expect(agent.connections).toBe(2), {
      timeout: 3_000
    });
    expect(second.requests).toHaveLength(1);
    expect(first.requests).toHaveLength(1);
  });

  it("resolves the refreshed ticket URL after token expiration", async () => {
    const expired = await gateway({
      authError: { code: "token_expired", message: "Expired ticket." }
    });
    const renewed = await gateway();
    const resolveProxy = vi.fn(async () => ["DIRECT"]);
    await expect(
      pingOfficialAgent({
        ...clientOptions(expired.wsUrl, resolveProxy),
        refreshToken: async () => ({
          wsUrl: renewed.wsUrl,
          token: "new-private-ticket",
          expiresAt: new Date(Date.now() + 900_000).toISOString()
        })
      })
    ).resolves.toMatchObject({ ok: true });
    expect(resolveProxy.mock.calls).toEqual([[expired.wsUrl], [renewed.wsUrl]]);
  });

  it("starts the auth budget only after Upgrade completes", async () => {
    const agent = await gateway({ upgradeDelay: 300, authDelay: 300 });
    await expect(client(agent.wsUrl).testPing()).resolves.toMatchObject({
      auth: { tenantId: "tenant" }
    });
  });

  it("distinguishes stalled Upgrade, auth, Ping and resolver phases", async () => {
    const stalledUpgrade = createTcpServer();
    const port = await listen(stalledUpgrade);
    await expect(
      client(`ws://127.0.0.1:${port}`).testPing()
    ).rejects.toMatchObject({ code: "connect_timeout" });
    const stalledAuth = await gateway({ authDelay: null });
    await expect(client(stalledAuth.wsUrl).testPing()).rejects.toMatchObject({
      code: "auth_timeout"
    });
    const stalledPing = await gateway({ pingOp: null });
    await expect(client(stalledPing.wsUrl).testPing()).rejects.toMatchObject({
      code: "ping_timeout"
    });
    await expect(
      client(stalledPing.wsUrl, () => new Promise(() => undefined)).testPing()
    ).rejects.toMatchObject({ code: "proxy_resolution_failed" });
  });

  it("does not mistake a different control response for Pong", async () => {
    const agent = await gateway({ pingOp: "catalog.ok" });
    await expect(client(agent.wsUrl).testPing()).rejects.toMatchObject({
      code: "ping_error"
    });
  });

  it("preserves Upgrade status and redacts rejected ticket details", async () => {
    const httpServer = createHttpServer((_req, res) =>
      res.writeHead(403).end()
    );
    const port = await listen(httpServer);
    await expect(
      client(`ws://127.0.0.1:${port}`).testPing()
    ).rejects.toMatchObject({
      code: "upgrade_error",
      message: expect.stringContaining("403")
    });
    const agent = await gateway({
      authError: {
        code: "auth_error",
        message:
          "Denied private-session-ticket for https://proxy-user:proxy-pass@127.0.0.1:8080/?token=url-secret"
      }
    });
    await expect(client(agent.wsUrl).testPing()).rejects.toMatchObject({
      code: "auth_error",
      message: "Denied [redacted] for https://127.0.0.1:8080"
    });
  });

  it("keeps network errno and aggregated causes while redacting credential values", () => {
    const dnsError = Object.assign(
      new Error("getaddrinfo ENOTFOUND gateway.invalid"),
      { code: "ENOTFOUND" }
    );
    expect(classifyOfficialAgentConnectError(dnsError, "DIRECT")).toMatchObject(
      { code: "dns_error", message: expect.stringContaining("ENOTFOUND") }
    );
    const refused = Object.assign(
      new Error("connect ECONNREFUSED 127.0.0.1:9"),
      { code: "ECONNREFUSED" }
    );
    const unavailable = Object.assign(new Error("connect ENETUNREACH ::1:9"), {
      code: "ENETUNREACH"
    });
    const result = classifyOfficialAgentConnectError(
      new AggregateError([refused, unavailable]),
      "DIRECT"
    );
    expect(result.code).toBe("tcp_error");
    expect(result.message).toContain("ECONNREFUSED");
    expect(result.message).toContain("ENETUNREACH");
    const raw =
      'Proxy error, http://proxy-user:proxy-pass@127.0.0.1:1/path?token=secret-query, proxy-user proxy-pass Bearer other-secret {"password":"another secret"}';
    const message = redactOfficialAgentDiagnostic(raw, [
      "http://proxy-user:proxy-pass@127.0.0.1:1"
    ]);
    expect(message).toContain("127.0.0.1:1");
    for (const secret of [
      "proxy-user",
      "proxy-pass",
      "secret-query",
      "other-secret",
      "another secret"
    ])
      expect(message).not.toContain(secret);
  });
});
