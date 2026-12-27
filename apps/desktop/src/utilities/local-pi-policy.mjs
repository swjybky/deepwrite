import { readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { createInterface } from "node:readline";

async function syncAuth(signal) {
  const socket = createConnection(process.env.DEEPWRITE_PI_AUTH_SOCKET);
  const lines = createInterface({ input: socket });
  const timer = setTimeout(() => socket.destroy(), 70_000);
  const cancel = () => socket.destroy();
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    if (signal?.aborted) throw new Error("Pi authentication interrupted.");
    socket.write(
      readFileSync(process.env.DEEPWRITE_PI_AUTH_TOKEN_FILE, "utf8").trim() +
        "\n"
    );
    socket.write(
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }) + "\n"
    );
    socket.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "refresh", arguments: {} }
      }) + "\n"
    );
    for await (const line of lines) {
      const reply = JSON.parse(line);
      if (reply.id !== 2) continue;
      if (reply.error || reply.result?.isError) throw new Error("Auth failed.");
      return;
    }
    throw new Error("Auth bridge closed.");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    lines.close();
    socket.destroy();
  }
}

// This extension runs inside the selected Pi CLI, never in the renderer.
export default function deepWritePolicy(pi) {
  const { roles, files } = JSON.parse(process.env.DEEPWRITE_PI_POLICY);
  const copies = new Set(files.map(({ name }) => name));
  if (process.env.DEEPWRITE_PI_AUTH_SOCKET) {
    pi.on("context", async (_event, ctx) => {
      try {
        await syncAuth(ctx.signal);
      } catch {
        ctx.abort();
        throw new Error("Pi authentication failed.");
      }
    });
  }
  for (const { name, description, inputSchema } of files) {
    const tool = "mcp__deepwrite_copies__" + name;
    // Override native file operations before enabling them. Keep the model's
    // familiar names, with actual I/O delegated to the host's binding checks.
    pi.registerTool({
      name,
      label: name,
      description,
      parameters: inputSchema,
      executionMode: "sequential",
      prepareLoadout: () => ({ hiddenDeclarations: [tool] }),
      reachesTools: () => [tool],
      async execute(_id, input, signal, _onUpdate, ctx) {
        const { result, isError } = await ctx.executeTool(tool, input, {
          signal
        });
        return { ...result, isError };
      }
    });
  }

  const deny = {
    block: true,
    reason: "Use only this work's mapped tools and team."
  };
  pi.on("tool_call", ({ toolName, input }) => {
    if (
      copies.has(toolName) ||
      toolName.startsWith("mcp__deepwrite_work__") ||
      toolName.startsWith("mcp__deepwrite_copies__")
    )
      return;
    if (toolName !== "subagent") return deny;
    // The plugin also offers file management, arbitrary working directories,
    // external runners and background jobs. Only foreground role tasks belong here.
    const tasks = input.tasks ?? (input.agent ? [input] : []);
    if (
      !Array.isArray(tasks) ||
      !tasks.length ||
      !tasks.every(
        (task) =>
          roles.includes(task?.agent) &&
          typeof task.task === "string" &&
          task.task.trim()
      )
    )
      return deny;
    const clean = tasks.map(({ agent, task }) => ({ agent, task }));
    for (const key of Object.keys(input)) delete input[key];
    Object.assign(input, clean.length === 1 ? clean[0] : { tasks: clean }, {
      async: false,
      context: "fresh"
    });
  });
  // The host checks the command before submitting any prose. A failed
  // extension load must never fall back to Pi's unrestricted built-ins.
  pi.registerCommand("deepwrite-policy", { handler: async () => {} });
}
