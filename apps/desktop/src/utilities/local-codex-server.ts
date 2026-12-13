import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import { createInterface } from "node:readline";
import { version } from "../../package.json";
import { record } from "./antigravity-permission";
import type { LocalSdkContext } from "./local-agent-sdk";

export class CodexProbeError extends Error {
  constructor(
    readonly state: "offline" | "unavailable" | "incompatible" | "restricted"
  ) {
    super("Could not verify the local Codex installation.");
  }
}

export interface CodexServer {
  home: string;
  readonly accountVersion: number;
  request(method: string, params?: object): Promise<Record<string, unknown>>;
}

// The app server uses newline-delimited messages, without MCP's jsonrpc field.
// Keep requests sequential so the one-shot probe has no dangling continuations.
export async function withCodexServer<T>(
  ctx: LocalSdkContext,
  overrides: string[],
  inspect: (server: CodexServer) => Promise<T>
): Promise<T> {
  ctx.signal.throwIfAborted();
  if (!isAbsolute(ctx.executable) || !isAbsolute(ctx.cwd))
    throw new CodexProbeError("unavailable");
  if (
    Object.keys(ctx.env).some(
      (key) => /^(?:CODEX|OPENAI)_/iu.test(key) && key !== "CODEX_HOME"
    )
  )
    throw new CodexProbeError("restricted");
  const child = spawn(
    ctx.executable,
    [
      "app-server",
      "--stdio",
      ...overrides.flatMap((value) => ["--config", value])
    ],
    {
      cwd: ctx.cwd,
      env: ctx.env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"]
    }
  );
  const exited = new Promise<void>((resolve) =>
    child.once("close", () => resolve())
  );
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const replies = lines[Symbol.asyncIterator]();
  let failure = new CodexProbeError("incompatible");
  let outputSize = 0;
  let accountVersion = 0;
  let lastId = 0;
  const stop = () => {
    lines.close();
    child.kill();
  };
  const timeout = setTimeout(() => {
    failure = new CodexProbeError("offline");
    stop();
  }, 12_000);
  child.once("error", () => {
    failure = new CodexProbeError("unavailable");
    lines.close();
  });
  child.stdin.on("error", stop);
  lines.on("error", stop);
  child.stdout.on("data", (chunk: Buffer) => {
    outputSize += chunk.length;
    if (outputSize > 8 * 1024 * 1024) stop();
  });
  ctx.signal.addEventListener("abort", stop, { once: true });

  async function request(
    method: string,
    params: object = {}
  ): Promise<Record<string, unknown>> {
    const id = ++lastId;
    child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    while (true) {
      const line = await replies.next();
      ctx.signal.throwIfAborted();
      if (line.done) throw failure;
      let msg: Record<string, unknown>;
      try {
        msg = record(JSON.parse(line.value));
      } catch {
        throw new CodexProbeError("incompatible");
      }
      if (msg.method === "account/updated") accountVersion++;
      if (msg.id === undefined) continue;
      if (msg.id !== id || msg.method !== undefined)
        throw new CodexProbeError("incompatible");
      if (msg.error) {
        const missing = record(msg.error).code === -32601;
        if (missing && method === "account/rateLimits/read") return {};
        throw new CodexProbeError(missing ? "incompatible" : "offline");
      }
      if (
        !msg.result ||
        typeof msg.result !== "object" ||
        Array.isArray(msg.result)
      )
        throw new CodexProbeError("incompatible");
      return record(msg.result);
    }
  }

  try {
    const { codexHome } = await request("initialize", {
      clientInfo: { name: "deepwrite", title: "DeepWrite", version }
    });
    if (typeof codexHome !== "string" || !isAbsolute(codexHome))
      throw new CodexProbeError("incompatible");
    child.stdin.write('{"method":"initialized"}\n');
    return await inspect({
      home: codexHome,
      get accountVersion() {
        return accountVersion;
      },
      request
    });
  } finally {
    clearTimeout(timeout);
    ctx.signal.removeEventListener("abort", stop);
    // Closing stdin lets the CLI and its npm launcher shut down together.
    lines.close();
    child.stdin.end();
    await new Promise<void>((resolve) => {
      const force = setTimeout(() => {
        child.kill("SIGKILL");
        resolve();
      }, 500);
      void exited.then(() => {
        clearTimeout(force);
        resolve();
      });
    });
  }
}
