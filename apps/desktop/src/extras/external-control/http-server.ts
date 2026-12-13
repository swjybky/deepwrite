import type { ExternalControlClient } from "@deepwrite/contracts/external-control";
import { Server as McpServer } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  isInitializeRequest,
  ListToolsRequestSchema
} from "@modelcontextprotocol/sdk/types.js";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse
} from "node:http";
import { isIP, type AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { ExternalControlError } from "./errors";
import { listMcpTools, mcpToolResult } from "./mcp-tools";

/** Every IPv4 interface, so agents on the local network can connect too. */
const LISTEN_HOST = "0.0.0.0";
export const EXTERNAL_CONTROL_HTTP_HOST = "127.0.0.1";
export const EXTERNAL_CONTROL_HTTP_PATH = "/mcp";
const MAX_BODY_BYTES = 20 << 20;
const MAX_SESSIONS = 64;

export interface ExternalControlHttpOptions {
  /** 0 lets the system choose. A busy preferred port falls back to that. */
  port: number;
  token: string;
  version: string;
  instructions: string;
  authorize(client: ExternalControlClient): Promise<void>;
  handleCall(
    tool: string,
    args: Record<string, unknown>,
    client: ExternalControlClient
  ): Promise<unknown>;
}

interface Session {
  transport: StreamableHTTPServerTransport;
  client(): ExternalControlClient;
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function reply(
  response: ServerResponse,
  status: number,
  message: string,
  headers: Record<string, string> = {}
): void {
  if (response.headersSent) return;
  response.writeHead(status, {
    "content-type": "application/json",
    ...headers
  });
  response.end(
    JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32000, message }
    })
  );
}

function readBody(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("too_large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("invalid_json"));
      }
    });
    request.on("error", reject);
  });
}

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const failed = (error: Error) => {
      server.off("listening", listening);
      reject(error);
    };
    const listening = () => {
      server.off("error", failed);
      resolve();
    };
    server.once("error", failed);
    server.once("listening", listening);
    server.listen(port, LISTEN_HOST);
  });
}

/** Private LAN ranges only; proxy TUN and VPN interfaces reach no neighbour. */
function isPrivateLan(address: string): boolean {
  const [a = 0, b = 0] = address.split(".").map(Number);
  return (
    a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
  );
}

/** This computer's addresses on the local network. */
function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter(
      (item) =>
        !!item &&
        item.family === "IPv4" &&
        !item.internal &&
        isPrivateLan(item.address)
    )
    .map((item) => item!.address);
}

/** Streamable HTTP MCP for agents here and on the local network. */
export function createExternalControlHttpServer(
  options: ExternalControlHttpOptions
) {
  const expectedToken = digest(options.token);
  const sessions = new Map<string, Session>();
  let server: Server | undefined;
  let port = 0;

  function authorized(request: IncomingMessage): boolean {
    const header = request.headers.authorization ?? "";
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    return !!match?.[1] && timingSafeEqual(digest(match[1]), expectedToken);
  }

  // Blocks DNS rebinding: clients name this server by an IP, never a domain.
  function trustedHost(request: IncomingMessage): boolean {
    const host = request.headers.host?.toLowerCase() ?? "";
    const match = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(host);
    if (!match?.[1] || Number(match[2]) !== port) return false;
    const name = match[1].replace(/^\[|\]$/g, "");
    return name === "localhost" || isIP(name) !== 0;
  }

  async function closeSession(id: string): Promise<void> {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    await session.transport.close().catch(() => undefined);
  }

  async function openSession(): Promise<StreamableHTTPServerTransport> {
    if (sessions.size >= MAX_SESSIONS) {
      const oldest = sessions.keys().next().value;
      if (oldest) await closeSession(oldest);
    }
    const mcp = new McpServer(
      { name: "deepwrite", version: options.version },
      { capabilities: { tools: {} }, instructions: options.instructions }
    );
    const client = (): ExternalControlClient => {
      const info = mcp.getClientVersion();
      return {
        name: info?.name?.trim().slice(0, 120) || "unknown",
        ...(info?.version?.trim()
          ? { version: info.version.trim().slice(0, 60) }
          : {})
      };
    };
    mcp.setRequestHandler(ListToolsRequestSchema, listMcpTools);
    mcp.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      try {
        const caller = client();
        await options.authorize(caller);
        return mcpToolResult(
          await options.handleCall(params.name, params.arguments ?? {}, caller)
        );
      } catch (error: unknown) {
        const text =
          error instanceof ExternalControlError
            ? `${error.code}: ${error.message}`
            : "external.not_ready: DeepWrite 暂时无法完成这次操作。";
        return { isError: true, content: [{ type: "text", text }] };
      }
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id) => {
        sessions.set(id, { transport, client });
      }
    });
    transport.onclose = () => {
      if (transport.sessionId) sessions.delete(transport.sessionId);
    };
    await mcp.connect(transport);
    return transport;
  }

  async function serve(
    request: IncomingMessage,
    response: ServerResponse
  ): Promise<void> {
    const path = (request.url ?? "").split("?")[0];
    if (path !== EXTERNAL_CONTROL_HTTP_PATH) {
      reply(response, 404, "Not found");
      return;
    }
    if (!trustedHost(request) || request.headers.origin) {
      reply(response, 403, "Forbidden host");
      return;
    }
    if (!authorized(request)) {
      reply(response, 401, "Unauthorized", {
        "www-authenticate": 'Bearer realm="deepwrite"'
      });
      return;
    }
    const header = request.headers["mcp-session-id"];
    const id = Array.isArray(header) ? header[0] : header;
    const session = id ? sessions.get(id) : undefined;
    if (id && !session) {
      reply(response, 404, "Session not found");
      return;
    }
    if (request.method === "POST") {
      let body: unknown;
      try {
        body = await readBody(request);
      } catch (error: unknown) {
        reply(
          response,
          error instanceof Error && error.message === "too_large" ? 413 : 400,
          "Invalid request body"
        );
        return;
      }
      if (session) {
        await session.transport.handleRequest(request, response, body);
        return;
      }
      if (!isInitializeRequest(body)) {
        reply(response, 400, "Missing session id");
        return;
      }
      const transport = await openSession();
      await transport.handleRequest(request, response, body);
      return;
    }
    if (request.method === "GET" || request.method === "DELETE") {
      if (!session) {
        reply(response, 400, "Missing session id");
        return;
      }
      await session.transport.handleRequest(request, response);
      return;
    }
    reply(response, 405, "Method not allowed", {
      allow: "GET, POST, DELETE"
    });
  }

  return {
    get port(): number {
      return port;
    },
    get url(): string {
      return `http://${EXTERNAL_CONTROL_HTTP_HOST}:${port}${EXTERNAL_CONTROL_HTTP_PATH}`;
    },
    /** Read each time: Wi-Fi and VPN changes move these. */
    lanUrls(): string[] {
      return lanAddresses().map(
        (address) => `http://${address}:${port}${EXTERNAL_CONTROL_HTTP_PATH}`
      );
    },
    async start(): Promise<void> {
      const created = createServer((request, response) => {
        serve(request, response).catch(() =>
          reply(response, 500, "Internal error")
        );
      });
      try {
        await listen(created, options.port);
      } catch (error: unknown) {
        if (
          (error as NodeJS.ErrnoException).code !== "EADDRINUSE" ||
          !options.port
        )
          throw error;
        await listen(created, 0);
      }
      port = (created.address() as AddressInfo).port;
      server = created;
    },
    /** Its sessions end; the agent reconnects and is asked about again. */
    disconnectClient(name: string): void {
      for (const [id, session] of sessions)
        if (session.client().name === name) void closeSession(id);
    },
    async stop(): Promise<void> {
      const running = server;
      server = undefined;
      await Promise.all([...sessions.keys()].map(closeSession));
      if (!running) return;
      await new Promise<void>((resolve) => {
        running.close(() => resolve());
        running.closeAllConnections();
      });
    }
  };
}

export type ExternalControlHttpServer = ReturnType<
  typeof createExternalControlHttpServer
>;
