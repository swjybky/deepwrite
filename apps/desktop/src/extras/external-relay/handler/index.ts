import { findExternalControlTool } from "@deepwrite/contracts/external-control";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  InitializedNotificationSchema,
  CancelledNotificationSchema,
  InitializeRequestSchema,
  JSONRPCMessageSchema,
  ListToolsRequestSchema,
  McpError,
  type RequestId
} from "@modelcontextprotocol/sdk/types.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { ExternalControlError } from "../../external-control/errors";
import { listMcpTools, mcpToolResult } from "../../external-control/mcp-tools";
import {
  grantKey,
  whileActive,
  type RemoteCallContext,
  type RemoteInvoke
} from "./types";

import { MCP_VERSION, MAX_REQUEST, tunnelErrors } from "../tunnel/frame";
const MAX_SESSIONS = 64;
const MAX_SESSIONS_PER_GRANT = 8;

interface HandlerOptions {
  version: string;
  authorize(context: RemoteCallContext, signal: AbortSignal): Promise<void>;
  invoke: RemoteInvoke;
}

interface Session {
  id: string;
  owner: string;
  context: RemoteCallContext;
  ready: boolean;
  active: Map<RequestId, AbortController>;
  lifetime: AbortController;
  transport: WebStandardStreamableHTTPServerTransport;
  expiry?: NodeJS.Timeout;
}

function problem(
  status: number,
  code: number,
  message: string,
  id: RequestId | null = null
) {
  return Response.json(
    { jsonrpc: "2.0", id, error: { code, message } },
    { status }
  );
}
const missing = () =>
  problem(tunnelErrors.http.not_found, -32001, "Session not found");
const denied = () => problem(tunnelErrors.http.scope, -32000, "Access denied");

export function createRemoteMcpHandler(options: HandlerOptions) {
  const sessions = new Map<string, Session>();
  const requestScope = new AsyncLocalStorage<{
    context: RemoteCallContext;
    signal: AbortSignal;
  }>();

  async function close(session: Session) {
    sessions.delete(session.id);
    clearTimeout(session.expiry);
    session.lifetime.abort();
    session.active.clear();
    await session.transport.close();
  }

  async function createSession(context: RemoteCallContext, json: boolean) {
    const id = randomUUID();
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: () => id,
      enableJsonResponse: json,
      maxRequestBodySize: MAX_REQUEST
    });
    const session: Session = {
      id,
      owner: grantKey(context.auth),
      context,
      ready: false,
      active: new Map(),
      lifetime: new AbortController(),
      transport
    };
    const server = new Server(
      { name: "deepwrite", version: options.version },
      { capabilities: { tools: {} } }
    );
    server.setRequestHandler(ListToolsRequestSchema, listMcpTools);
    server.setRequestHandler(
      CallToolRequestSchema,
      async ({ params }, extra) => {
        const tool = findExternalControlTool(params.name);
        const args = params.arguments ?? {};
        if (!tool || !tool.inputSchema.safeParse(args).success)
          throw new McpError(
            tunnelErrors.rpc.invalid_params_or_tool,
            "Unknown tool or invalid parameters"
          );
        const scope = requestScope.getStore();
        if (!scope)
          throw new McpError(ErrorCode.InternalError, "Missing call context");
        try {
          const signal = AbortSignal.any([scope.signal, extra.signal]);
          signal.throwIfAborted();
          const result = await whileActive(signal, () =>
            options.invoke(scope.context, params.name, args, signal)
          );
          return mcpToolResult(result);
        } catch (error) {
          const text =
            error instanceof ExternalControlError
              ? `${error.code}: ${error.message}`
              : "external.not_ready: Tool execution unavailable.";
          return { isError: true, content: [{ type: "text", text }] };
        }
      }
    );
    // SDK tracks requests by their typed JSON-RPC id. Release it only after the
    // response is handed to the transport (an SSE HEAD may precede execution).
    const send = transport.send.bind(transport);
    transport.send = async (message, sendOptions) => {
      try {
        await send(message, sendOptions);
      } finally {
        if (
          "id" in message &&
          message.id !== undefined &&
          !("method" in message)
        )
          session.active.delete(message.id);
      }
    };
    sessions.set(id, session);
    await server.connect(transport);
    const expire = () => {
      const remaining = Date.parse(context.auth.expiresAt) - Date.now();
      if (remaining <= 0) {
        void close(session);
        return;
      }
      session.expiry = setTimeout(expire, Math.min(remaining, 2_147_483_647));
      session.expiry.unref();
    };
    expire();
    return session;
  }

  async function handle(
    request: Request,
    context: RemoteCallContext
  ): Promise<Response> {
    const { auth } = context;
    if (
      auth.scope !== "mcp:tools" ||
      !Number.isFinite(Date.parse(auth.expiresAt)) ||
      Date.now() >= Math.min(Date.parse(auth.expiresAt), context.deadline) ||
      request.signal.aborted
    )
      return denied();
    if (request.method !== "POST" && request.method !== "DELETE")
      return new Response(null, {
        status: 405,
        headers: { allow: "POST, DELETE" }
      });
    const version = request.headers.get("mcp-protocol-version");
    if (version !== null && version !== MCP_VERSION)
      return problem(400, -32000, "Unsupported protocol version");
    const id = request.headers.get("mcp-session-id");
    let session = id ? sessions.get(id) : undefined;
    if (
      id !== null &&
      (!session ||
        session.context.epoch !== context.epoch ||
        session.owner !== grantKey(auth) ||
        session.context.auth.grantVersion !== auth.grantVersion)
    )
      return missing();
    if (request.method === "DELETE") {
      if (!session) return problem(400, -32000, "Missing session id");
      await close(session);
      return new Response(null, { status: 200 });
    }
    const accept = request.headers.get("accept")?.toLowerCase() ?? "";
    if (
      !accept.includes("application/json") ||
      !accept.includes("text/event-stream")
    )
      return problem(
        tunnelErrors.http.accept,
        -32000,
        "Both JSON and SSE must be accepted"
      );
    if (
      request.headers
        .get("content-type")
        ?.split(";")[0]
        ?.trim()
        .toLowerCase() !== "application/json"
    )
      return problem(
        tunnelErrors.http.content_type,
        -32000,
        "Expected application/json"
      );
    let raw: unknown;
    try {
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength > MAX_REQUEST)
        return problem(
          tunnelErrors.http.request_too_large,
          -32000,
          "Request too large"
        );
      raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
      return problem(400, tunnelErrors.rpc.parse_error, "Invalid JSON");
    }
    const parsed = JSONRPCMessageSchema.safeParse(raw);
    if (!parsed.success)
      return problem(400, ErrorCode.InvalidRequest, "Invalid JSON-RPC message");
    const message = parsed.data;
    const method = "method" in message ? message.method : undefined;
    const rpcId =
      "id" in message && "method" in message ? message.id : undefined;
    if (method === "initialize") {
      const init = InitializeRequestSchema.safeParse(message);
      if (!init.success || session)
        return problem(
          400,
          ErrorCode.InvalidRequest,
          "Invalid initialization",
          rpcId
        );
      try {
        await options.authorize(context, request.signal);
      } catch {
        return problem(403, -32000, "desktop_approval_required", rpcId);
      }
      if (
        request.signal.aborted ||
        Date.now() >= Math.min(Date.parse(auth.expiresAt), context.deadline)
      )
        return denied();
      if (
        sessions.size >= MAX_SESSIONS ||
        [...sessions.values()].filter((s) => s.owner === grantKey(auth))
          .length >= MAX_SESSIONS_PER_GRANT
      )
        return problem(
          tunnelErrors.http.OVER_CAPACITY,
          -32000,
          "Session limit reached"
        );
      session = await createSession(
        context,
        accept.indexOf("application/json") < accept.indexOf("text/event-stream")
      );
      raw = {
        ...message,
        params: { ...init.data.params, protocolVersion: MCP_VERSION }
      };
    }
    if (!session) return problem(400, -32000, "Missing session id");
    if (!sessions.has(session.id) || request.signal.aborted) return missing();
    if (
      method === "notifications/initialized" &&
      rpcId === undefined &&
      InitializedNotificationSchema.safeParse(message).success
    )
      session.ready = true;
    if (method !== "initialize" && !session.ready)
      return problem(
        400,
        ErrorCode.InvalidRequest,
        "Session is not initialized",
        rpcId
      );

    if (method === "notifications/cancelled" && rpcId === undefined) {
      const cancelled = CancelledNotificationSchema.safeParse(message);
      if (cancelled.success) {
        // initialize is never cancellable. Other requests propagate the same
        // signal into Main; the writer receives only the cancellation outcome.
        const target = cancelled.data.params.requestId;
        if (session.ready && target !== undefined)
          session.active.get(target)?.abort();
      }
      return new Response(null, { status: 202 });
    }
    if (rpcId !== undefined && session.active.has(rpcId))
      return problem(
        400,
        ErrorCode.InvalidRequest,
        "Duplicate active request id",
        rpcId
      );

    const controller = new AbortController();
    if (rpcId !== undefined) session.active.set(rpcId, controller);
    const signal = AbortSignal.any([
      request.signal,
      controller.signal,
      session.lifetime.signal
    ]);
    const transport = session.transport;
    // Closing a stateful SDK transport discards its JSON response writer.
    // Release the awaiting HTTP call even if its business task outlives it.
    const lifetime = session.lifetime.signal;
    let closed!: () => void;
    const gone = new Promise<Response>((resolve) => {
      closed = () => resolve(missing());
      lifetime.addEventListener("abort", closed, { once: true });
    });
    try {
      return await Promise.race([
        gone,
        requestScope.run({ context, signal }, () =>
          transport.handleRequest(request, { parsedBody: raw })
        )
      ]);
    } finally {
      lifetime.removeEventListener("abort", closed);
    }
  }

  return {
    handle,
    async closeEpoch(epoch: string) {
      await Promise.all(
        [...sessions.values()]
          .filter((s) => s.context.epoch === epoch)
          .map(close)
      );
    },
    async revoke(epoch: string, grantId: string, version: number) {
      await Promise.all(
        [...sessions.values()]
          .filter(
            (s) =>
              s.context.epoch === epoch &&
              s.context.auth.grantId === grantId &&
              s.context.auth.grantVersion <= version
          )
          .map(close)
      );
    }
  };
}
