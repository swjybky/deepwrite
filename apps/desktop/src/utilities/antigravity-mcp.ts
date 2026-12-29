import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, mkdtemp, rm, unlink } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { canonicalWritingToolName } from "@deepwrite/contracts";
import { writeFileAtomic } from "@deepwrite/shared/node";
import { record } from "./antigravity-permission";

// macOS sockaddr_un.sun_path is 104 bytes including the NUL terminator.
export const MAX_UNIX_SOCKET_PATH_BYTES = 103;

async function resolveUnixSocketEndpoint(
  preferredDir: string,
  id: string
): Promise<{ endpoint: string; socketDir?: string }> {
  const preferred = join(preferredDir, `dw-${id}`);
  if (Buffer.byteLength(preferred, "utf8") <= MAX_UNIX_SOCKET_PATH_BYTES) {
    return { endpoint: preferred };
  }
  const bases = [...new Set([tmpdir(), "/tmp"])];
  for (const base of bases) {
    if (
      Buffer.byteLength(join(base, "dw-000000", "s"), "utf8") >
      MAX_UNIX_SOCKET_PATH_BYTES
    )
      continue;
    let dir: string | undefined;
    try {
      dir = await mkdtemp(join(base, "dw-"));
      await chmod(dir, 0o700);
      const endpoint = join(dir, "s");
      if (Buffer.byteLength(endpoint, "utf8") <= MAX_UNIX_SOCKET_PATH_BYTES) {
        return { endpoint, socketDir: dir };
      }
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    } catch {
      if (dir)
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  throw new Error(
    "Unable to allocate a Unix socket path within the 103-byte limit."
  );
}

export interface AntigravityMcpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const MCP_VERSIONS = new Set([
  "2024-11-05",
  "2025-03-26",
  "2025-06-18",
  "2025-11-25"
]);
export const mcpText = (text: string, isError = false) => ({
  content: [{ type: "text" as const, text }],
  ...(isError ? { isError } : {})
});

export async function openAntigravityMcp(options: {
  tmp: string;
  tools: readonly AntigravityMcpTool[];
  signal: AbortSignal;
  /** `meta` is the request's `_meta`, where some hosts identify the caller. */
  call(
    name: string,
    args: unknown,
    meta: Record<string, unknown>
  ): Promise<unknown>;
}) {
  const id = randomBytes(8).toString("hex");
  let socketDir: string | undefined;
  let endpoint: string;
  if (process.platform === "win32") {
    endpoint = `\\\\.\\pipe\\deepwrite-antigravity-${id}`;
  } else {
    ({ endpoint, socketDir } = await resolveUnixSocketEndpoint(
      options.tmp,
      id
    ));
  }
  const token = randomBytes(32).toString("hex");
  // The bridge reads the token from outside the mapping, so config files hold no secret.
  const tokenFile = join(options.tmp, `dw-${id}.token`);
  const clients = new Set<Socket>();
  let closed = false;
  const server = createServer((socket) => {
    clients.add(socket);
    socket.on("error", () => socket.destroy());
    socket.on("close", () => clients.delete(socket));
    socket.setTimeout(10_000, () => socket.destroy());
    let authenticated = false;
    let initialized = false;
    const seen = new Set<number | string>();
    const lines = createInterface({ input: socket, crlfDelay: Infinity });
    lines.on("line", (line): void => {
      if (closed || line.length > 2 * 1024 * 1024) {
        socket.destroy();
        return;
      }
      if (!authenticated) {
        const bytes = Buffer.from(line);
        const expected = Buffer.from(token);
        if (
          options.signal.aborted ||
          bytes.length !== expected.length ||
          !timingSafeEqual(bytes, expected)
        ) {
          socket.destroy();
          return;
        }
        authenticated = true;
        socket.setTimeout(0);
        return;
      }
      let message: Record<string, unknown>;
      try {
        message = record(JSON.parse(line));
      } catch {
        socket.destroy();
        return;
      }
      if (
        message.jsonrpc !== "2.0" ||
        (typeof message.id !== "number" && typeof message.id !== "string")
      )
        return;
      const rpcId = message.id;
      if (seen.has(rpcId) || seen.size >= 10_000) return;
      seen.add(rpcId);
      const respond = (response: object) => {
        if (!closed && !socket.destroyed)
          socket.write(
            `${JSON.stringify({ jsonrpc: "2.0", id: rpcId, ...response })}\n`
          );
      };
      const params = record(message.params);
      if (message.method === "initialize" && !options.signal.aborted) {
        initialized = true;
        const protocolVersion =
          typeof params.protocolVersion === "string" &&
          MCP_VERSIONS.has(params.protocolVersion)
            ? params.protocolVersion
            : "2025-03-26";
        respond({
          result: {
            protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "deepwrite", version: "1" }
          }
        });
      } else if (initialized && message.method === "ping") {
        respond({ result: {} });
      } else if (
        initialized &&
        message.method === "tools/list" &&
        !options.signal.aborted
      ) {
        respond({ result: { tools: options.tools } });
      } else if (initialized && message.method === "tools/call") {
        const requested = typeof params.name === "string" ? params.name : "";
        const toolName = [requested, canonicalWritingToolName(requested)].find(
          (name) => options.tools.some((tool) => tool.name === name)
        );
        if (options.signal.aborted)
          respond({ result: mcpText("Run cancelled.", true) });
        else if (toolName) {
          void options
            .call(toolName, params.arguments ?? {}, record(params._meta))
            .then(
              (result) =>
                respond({
                  result: options.signal.aborted
                    ? mcpText("Run cancelled.", true)
                    : result
                }),
              () =>
                respond({
                  result: mcpText(
                    options.signal.aborted
                      ? "Run cancelled."
                      : "DeepWrite tool failed.",
                    true
                  )
                })
            );
        } else respond({ result: mcpText("Unknown DeepWrite tool.", true) });
      } else {
        respond({ error: { code: -32601, message: "Method not available" } });
      }
    });
  });
  const close = async () => {
    if (closed) return;
    closed = true;
    for (const client of clients) client.destroy();
    if (server.listening)
      await new Promise<void>((resolve) => server.close(() => resolve()));
    if (process.platform !== "win32")
      await unlink(endpoint).catch(() => undefined);
    await unlink(tokenFile).catch(() => undefined);
    if (socketDir)
      await rm(socketDir, { recursive: true, force: true }).catch(
        () => undefined
      );
  };
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(endpoint, () => {
        server.removeListener("error", reject);
        server.on("error", () => {
          void close();
        });
        resolve();
      });
    });
    if (process.platform !== "win32") await chmod(endpoint, 0o600);
    await writeFileAtomic(tokenFile, token);
  } catch (error) {
    await close();
    throw error;
  }
  return { endpoint, token, tokenFile, close };
}
