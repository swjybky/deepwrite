import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createRemoteMcpHandler } from "./index";
import { listMcpTools } from "../../external-control/mcp-tools";
import type { RemoteCallContext } from "./types";

function context(): RemoteCallContext {
  return {
    auth: {
      tenantId: "t",
      deviceId: randomUUID(),
      subjectId: "s",
      grantId: "g",
      grantVersion: 1,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      scope: "mcp:tools"
    },
    epoch: "e",
    traceId: "t",
    deadline: Date.now() + 30_000
  };
}
const target = new URL("https://example.invalid/v1/devices/test/mcp");
const accept = "application/json, text/event-stream";
const call = (method: string, id: number | string, params: unknown = {}) => ({
  jsonrpc: "2.0",
  method,
  id,
  params
});
const notify = (method: string, params: unknown = {}) => ({
  jsonrpc: "2.0",
  method,
  params
});
const init = call("initialize", 1, {
  protocolVersion: "2024-11-05",
  capabilities: {},
  clientInfo: { name: "same-client", version: "1" }
});

describe("relay Web Standard MCP transport", () => {
  it.each([
    ["application/json, text/event-stream", "application/json"],
    ["text/event-stream, application/json", "text/event-stream"]
  ])(
    "negotiates %s with an SDK client, lists the entire registry and returns UTF-8",
    async (media, contentType) => {
      const ctx = context();
      const handler = createRemoteMcpHandler({
        version: "1",
        authorize: async () => {},
        invoke: async () => ({ text: "一盏灯。🕯️" })
      });
      const seen: { method: string; type: string | null; status: number }[] =
        [];
      const client = new Client({ name: "writer", version: "1" });
      const transport = new StreamableHTTPClientTransport(target, {
        fetch: async (input, opts) => {
          const req = new Request(input, opts);
          req.headers.set("accept", media);
          const response = await handler.handle(req, ctx);
          seen.push({
            method: req.method,
            type: response.headers.get("content-type"),
            status: response.status
          });
          return response;
        }
      });
      try {
        await client.connect(transport);
        const listed = await client.listTools();
        expect(listed.tools).toEqual(listMcpTools().tools);
        expect(listed.tools).toHaveLength(42);
        expect(
          await client.callTool({ name: "get_app_status", arguments: {} })
        ).toMatchObject({
          content: [{ type: "text", text: '{"text":"一盏灯。🕯️"}' }]
        });
        expect(seen).toContainEqual({
          method: "POST",
          status: 200,
          type: contentType
        });
        expect(seen).toContainEqual({
          method: "POST",
          status: 202,
          type: null
        });
        await transport.terminateSession();
      } finally {
        await client.close();
        await handler.closeEpoch(ctx.epoch);
      }
    }
  );
  it("preserves ids, rejects invalid requests and isolates epoch, grant versions and subjects", async () => {
    const ctx = context();
    const authorize = vi.fn(async () => {});
    const handler = createRemoteMcpHandler({
      version: "1",
      authorize,
      invoke: async () => 1
    });
    const post = (body: unknown, id?: string, c = ctx) =>
      handler.handle(
        new Request(target, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept,
            ...(id && { "mcp-session-id": id })
          },
          body: JSON.stringify(body)
        }),
        c
      );
    const first = await post(init);
    expect(await first.json()).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: { protocolVersion: "2025-11-25" }
    });
    const sid = first.headers.get("mcp-session-id")!;
    expect(await post(call("tools/list", 2), sid)).toHaveProperty(
      "status",
      400
    );
    expect(await post(notify("notifications/initialized"), sid)).toHaveProperty(
      "status",
      202
    );
    for (const key of [
      "grantId",
      "grantVersion",
      "tenantId",
      "deviceId",
      "subjectId"
    ] as const) {
      const other = {
        ...ctx,
        auth: { ...ctx.auth, [key]: key === "grantVersion" ? 2 : "x" }
      };
      expect((await post(call("tools/list", 1), sid, other)).status).toBe(404);
    }
    expect(
      (await post(call("tools/list", 1), sid, { ...ctx, epoch: "new" })).status
    ).toBe(404);
    expect(
      await (
        await post([{ jsonrpc: "2.0", method: "tools/list", id: 1 }], sid)
      ).json()
    ).toMatchObject({ error: { code: -32600 } });
    expect(
      await (await post(call("not-a-method", "1"), sid)).json()
    ).toMatchObject({ id: "1", error: { code: -32601 } });
    expect(
      await (
        await post(
          call("tools/call", 3, { name: "missing", arguments: {} }),
          sid
        )
      ).json()
    ).toMatchObject({ id: 3, error: { code: -32602 } });
    await handler.revoke(ctx.epoch, ctx.auth.grantId, 1);
    expect((await post(call("tools/list", 1), sid)).status).toBe(404);
    expect(authorize).toHaveBeenCalledTimes(1);
  });
  it("cancels only the typed active id, aborts its execution and frees its HTTP response", async () => {
    const ctx = context();
    const seen: AbortSignal[] = [];
    const handler = createRemoteMcpHandler({
      version: "1",
      authorize: async () => {},
      invoke: async (_ctx, _tool, _args, signal) => {
        seen.push(signal);
        return new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(Error("cancelled")), {
            once: true
          })
        );
      }
    });
    const post = (body: unknown, id?: string) =>
      handler.handle(
        new Request(target, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept,
            ...(id && { "mcp-session-id": id })
          },
          body: JSON.stringify(body)
        }),
        ctx
      );
    const sid = (await post(init)).headers.get("mcp-session-id")!;
    await post(notify("notifications/initialized"), sid);
    const pending = post(
      call("tools/call", 3, { name: "get_app_status" }),
      sid
    );
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    await post(notify("notifications/cancelled", { requestId: "3" }), sid);
    expect(seen[0]!.aborted).toBe(false);
    await post(notify("notifications/cancelled", { requestId: 3 }), sid);
    expect(seen[0]!.aborted).toBe(true);
    expect(await (await pending).json()).toMatchObject({
      id: 3,
      result: { isError: true }
    });
    expect(
      await (await post(call("tools/list", 3), sid)).json()
    ).toHaveProperty("result");
    await handler.closeEpoch(ctx.epoch);
  });
});
