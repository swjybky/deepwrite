import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { request } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExternalControlError } from "./errors";
import {
  createExternalControlHttpServer,
  type ExternalControlHttpServer
} from "./http-server";

const TOKEN = "a".repeat(64);
let server: ExternalControlHttpServer | undefined;

async function start(
  overrides: Partial<Parameters<typeof createExternalControlHttpServer>[0]> = {}
) {
  server = createExternalControlHttpServer({
    port: 0,
    token: TOKEN,
    version: "1.0.0",
    instructions: "test",
    authorize: async () => undefined,
    handleCall: async (tool, args) => ({ tool, args }),
    ...overrides
  });
  await server.start();
  return server;
}

async function connect(url: string, token = TOKEN) {
  const client = new Client({ name: "probe-agent", version: "2.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { authorization: `Bearer ${token}` } }
    })
  );
  return client;
}

function statusFor(port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const sent = request(
      {
        host: "127.0.0.1",
        port,
        path: "/mcp",
        method: "POST",
        headers: { host, "content-type": "application/json" }
      },
      (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      }
    );
    sent.on("error", reject);
    sent.end("{}");
  });
}

afterEach(async () => {
  await server?.stop();
  server = undefined;
});

describe("external control HTTP server", () => {
  it("serves MCP on loopback and passes the client's own name", async () => {
    const handleCall = vi.fn(async (tool: string) => ({ ok: tool }));
    const authorize = vi.fn(async () => undefined);
    const running = await start({ handleCall, authorize });
    expect(running.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);

    const client = await connect(running.url);
    const { tools } = await client.listTools();
    expect(tools.some(({ name }) => name === "get_app_status")).toBe(true);

    const result = await client.callTool({
      name: "get_app_status",
      arguments: {}
    });
    expect(result.content).toEqual([
      { type: "text", text: JSON.stringify({ ok: "get_app_status" }) }
    ]);
    expect(authorize).toHaveBeenCalledWith({
      name: "probe-agent",
      version: "2.0.0"
    });
    expect(handleCall).toHaveBeenCalledWith(
      "get_app_status",
      {},
      { name: "probe-agent", version: "2.0.0" }
    );
    await client.close();
  });

  it("refuses a wrong token and a foreign host", async () => {
    const running = await start();
    await expect(connect(running.url, "b".repeat(64))).rejects.toThrow();

    const response = await fetch(running.url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        "content-type": "application/json",
        origin: "https://evil.example"
      },
      body: "{}"
    });
    expect(response.status).toBe(403);
  });

  it("accepts LAN IP hosts but refuses domain names", async () => {
    const running = await start();
    // Past the host check, a missing token is what stops these.
    expect(await statusFor(running.port, `192.168.1.20:${running.port}`)).toBe(
      401
    );
    expect(await statusFor(running.port, `[fe80::1]:${running.port}`)).toBe(
      401
    );
    expect(await statusFor(running.port, `evil.example:${running.port}`)).toBe(
      403
    );
    for (const url of running.lanUrls())
      expect(url).toMatch(/^http:\/\/\d+\.\d+\.\d+\.\d+:\d+\/mcp$/);
  });

  it("reports a refused approval as a tool error", async () => {
    const running = await start({
      authorize: async () => {
        throw new ExternalControlError("external.unauthorized", "denied");
      }
    });
    const client = await connect(running.url);
    const result = await client.callTool({
      name: "get_app_status",
      arguments: {}
    });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      { type: "text", text: "external.unauthorized: denied" }
    ]);
    await client.close();
  });

  it("falls back to a free port when the preferred one is taken", async () => {
    const first = await start();
    const second = createExternalControlHttpServer({
      port: first.port,
      token: TOKEN,
      version: "1.0.0",
      instructions: "test",
      authorize: async () => undefined,
      handleCall: async () => null
    });
    await second.start();
    expect(second.port).not.toBe(first.port);
    await second.stop();
  });
});
