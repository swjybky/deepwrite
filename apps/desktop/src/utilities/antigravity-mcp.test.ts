import { expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { mcpText, openAntigravityMcp } from "./antigravity-mcp";

function connectBridge(service: { endpoint: string; tokenFile: string }) {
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
        DEEPWRITE_AG_MCP_TOKEN_FILE: service.tokenFile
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
  return { worker, rpc };
}

const tools = [
  {
    name: "read",
    description: "Read this work",
    inputSchema: { type: "object" }
  }
];

it("bridges stdio to the per-run MCP service and rejects invalid, cancelled, and revoked credentials", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "dw-mcp-"));
  const controller = new AbortController();
  const call = vi.fn(async () => mcpText("Synthetic response"));
  const service = await openAntigravityMcp({
    tmp,
    signal: controller.signal,
    tools,
    call
  });
  const { worker, rpc } = connectBridge(service);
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
      await rpc(3, "tools/call", {
        _meta: { threadId: "thread-1" },
        name: "read",
        arguments: { id: "draft" }
      })
    ).toMatchObject({ result: mcpText("Synthetic response") });
    expect(call).toHaveBeenCalledExactlyOnceWith(
      "read",
      { id: "draft" },
      { threadId: "thread-1" }
    );
    // The former alias resolves to edit, which this service does not offer.
    expect(await rpc(5, "tools/call", { name: "write" })).toMatchObject({
      result: mcpText("Unknown DeepWrite tool.", true)
    });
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

it("keeps the second bridge usable when the first run is cancelled in the same directory", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "dw-mcp-"));
  const controller = new AbortController();
  const first = await openAntigravityMcp({
    tmp,
    tools,
    signal: controller.signal,
    call: async () => mcpText("first")
  });
  const second = await openAntigravityMcp({
    tmp,
    tools,
    signal: new AbortController().signal,
    call: async () => mcpText("second")
  });
  const bridge = connectBridge(second);
  try {
    expect(first.token).not.toBe(second.token);
    const wrong = createConnection(second.endpoint);
    await once(wrong, "connect");
    const rejected = once(wrong, "close");
    wrong.write(`${first.token}\n`);
    await rejected;
    await bridge.rpc(1, "initialize", {});
    controller.abort();
    await first.close();
    await expect(stat(first.tokenFile)).rejects.toMatchObject({
      code: "ENOENT"
    });
    expect(await bridge.rpc(2, "tools/call", { name: "read" })).toMatchObject({
      result: mcpText("second")
    });
  } finally {
    bridge.worker.kill();
    await Promise.all([first.close(), second.close()]);
    await rm(tmp, { recursive: true, force: true });
  }
});

it.skipIf(process.platform === "win32")(
  "falls back to a private short socket directory when a Chinese runtime path exceeds the 103-byte Unix socket limit and cleans it up on close",
  async () => {
    const base = await mkdtemp(join(tmpdir(), "dw-mcp-cn-"));
    const longTmp = join(
      base,
      "用户写作目录_中文长路径测试环境",
      "深写应用数据目录",
      "antigravity",
      "tmp"
    );
    await mkdir(longTmp, { recursive: true });
    expect(
      Buffer.byteLength(join(longTmp, `dw-${"0".repeat(16)}`), "utf8")
    ).toBeGreaterThan(103);

    const controller = new AbortController();
    const service = await openAntigravityMcp({
      tmp: longTmp,
      tools,
      signal: controller.signal,
      call: async () => mcpText("cn-ok")
    });
    const fallbackDir = dirname(service.endpoint);
    const bridge = connectBridge(service);
    try {
      expect(Buffer.byteLength(service.endpoint, "utf8")).toBeLessThanOrEqual(
        103
      );
      expect(fallbackDir).not.toBe(longTmp);
      expect((await stat(fallbackDir)).mode & 0o777).toBe(0o700);
      expect((await stat(service.endpoint)).mode & 0o777).toBe(0o600);
      await bridge.rpc(1, "initialize", {});
      expect(await bridge.rpc(2, "tools/call", { name: "read" })).toMatchObject(
        { result: mcpText("cn-ok") }
      );
    } finally {
      bridge.worker.kill();
      await service.close();
    }

    await expect(stat(service.endpoint)).rejects.toMatchObject({
      code: "ENOENT"
    });
    await expect(stat(fallbackDir)).rejects.toMatchObject({
      code: "ENOENT"
    });
    await expect(stat(service.tokenFile)).rejects.toMatchObject({
      code: "ENOENT"
    });
    await rm(base, { recursive: true, force: true });
  }
);

it.skipIf(process.platform === "win32")(
  "still allocates a <=103-byte private socket directory when TMPDIR itself is a long Chinese path",
  async () => {
    const base = await mkdtemp(join(tmpdir(), "dw-mcp-tmpdir-"));
    const longTmp = join(
      base,
      "超长中文临时目录路径_模拟环境变量覆盖",
      "深写应用临时目录",
      "tmp"
    );
    await mkdir(longTmp, { recursive: true });
    vi.stubEnv("TMPDIR", longTmp);
    let fallbackDir: string | undefined;
    try {
      const service = await openAntigravityMcp({
        tmp: longTmp,
        tools,
        signal: new AbortController().signal,
        call: async () => mcpText("ok")
      });
      fallbackDir = dirname(service.endpoint);
      try {
        expect(Buffer.byteLength(service.endpoint, "utf8")).toBeLessThanOrEqual(
          103
        );
        expect(fallbackDir).not.toBe(longTmp);
        expect((await stat(fallbackDir)).mode & 0o777).toBe(0o700);
      } finally {
        await service.close();
      }
      await expect(stat(fallbackDir)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      vi.unstubAllEnvs();
      await rm(base, { recursive: true, force: true });
    }
  }
);
