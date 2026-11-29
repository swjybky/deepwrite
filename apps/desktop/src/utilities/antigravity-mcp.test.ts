import { expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { mcpText, openAntigravityMcp } from "./antigravity-mcp";

it("bridges stdio to the per-run MCP service and rejects invalid, cancelled, and revoked credentials", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "dw-mcp-"));
  const controller = new AbortController();
  const call = vi.fn(async () => mcpText("Synthetic response"));
  const service = await openAntigravityMcp({
    tmp,
    signal: controller.signal,
    tools: [
      {
        name: "read",
        description: "Read this work",
        inputSchema: { type: "object" }
      }
    ],
    call
  });
  const worker = spawn(
    process.execPath,
    [
      fileURLToPath(
        new URL("../extras/antigravity/bridge-entry.ts", import.meta.url)
      )
    ],
    {
      env: {
        ...process.env,
        DEEPWRITE_AG_MCP_SOCKET: service.endpoint,
        DEEPWRITE_AG_MCP_TOKEN: service.token
      },
      stdio: ["pipe", "pipe", "pipe"]
    }
  );
  worker.stderr.resume();
  const lines = createInterface({ input: worker.stdout })[
    Symbol.asyncIterator
  ]();
  const rpc = async (id: number, method: string, params: object) => {
    worker.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`
    );
    const response = await lines.next();
    return JSON.parse(response.value as string) as {
      id: number;
      result: unknown;
    };
  };
  try {
    if (process.platform !== "win32")
      expect((await stat(service.endpoint)).mode & 0o777).toBe(0o600);
    const rejected = createConnection(service.endpoint);
    await once(rejected, "connect");
    const rejectedClose = once(rejected, "close");
    rejected.write(`${"0".repeat(service.token.length)}\n`);
    await rejectedClose;
    expect(
      await rpc(1, "initialize", { protocolVersion: "2025-03-26" })
    ).toMatchObject({
      id: 1,
      result: { protocolVersion: "2025-03-26", capabilities: { tools: {} } }
    });
    expect(await rpc(2, "tools/list", {})).toMatchObject({
      id: 2,
      result: { tools: [{ name: "read" }] }
    });
    expect(
      await rpc(3, "tools/call", { name: "read", arguments: { id: "draft" } })
    ).toMatchObject({ result: mcpText("Synthetic response") });
    expect(call).toHaveBeenCalledExactlyOnceWith("read", { id: "draft" });
    controller.abort();
    expect(await rpc(4, "tools/call", { name: "read" })).toMatchObject({
      result: mcpText("Run cancelled.", true)
    });
    expect(call).toHaveBeenCalledTimes(1);
    await service.close();
    const ended = createConnection(service.endpoint);
    expect((await once(ended, "error"))[0]).toMatchObject({ code: "ENOENT" });
  } finally {
    worker.kill();
    await service.close();
    await rm(tmp, { recursive: true, force: true });
  }
});
