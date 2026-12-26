// This extension runs inside the selected Pi CLI, never in the renderer.
export default function deepWritePolicy(pi) {
  const { roles, files } = JSON.parse(process.env.DEEPWRITE_PI_POLICY);
  const copies = new Set(files.map(({ name }) => name));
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
