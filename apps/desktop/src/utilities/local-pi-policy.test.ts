import { afterEach, expect, it, vi } from "vitest";
import { piCopyTools } from "./local-pi-copies";

afterEach(() => {
  vi.unstubAllEnvs();
});

async function policy() {
  const { tools } = piCopyTools(
    { cwd: "unused", workId: "book-demo", activePaths: [] },
    async () => {}
  );
  vi.stubEnv(
    "DEEPWRITE_PI_POLICY",
    JSON.stringify({ roles: ["reviewer", "editor"], files: tools })
  );
  const api = { on: vi.fn(), registerTool: vi.fn(), registerCommand: vi.fn() };
  const path = new URL("./local-pi-policy.mjs", import.meta.url);
  const extension = await import(path.href);
  extension.default(api);
  const call = api.on.mock.calls.find(([name]) => name === "tool_call")![1];
  return {
    api,
    call: (toolName: string, input: unknown = {}) => call({ toolName, input })
  };
}

it("allows only the lead's writing and copy tools", async () => {
  const { api, call } = await policy();
  expect(api.registerTool.mock.calls.map(([tool]) => tool.name)).toEqual([
    "read",
    "write",
    "edit"
  ]);
  for (const name of [
    "bash",
    "find",
    "ls",
    "grep",
    "tool_search",
    "codemode",
    "subagent_resume",
    "mcp__deepwrite_member__edit",
    "mcp__deepwrite_files__read"
  ])
    expect(call(name)).toMatchObject({ block: true });
  expect(call("mcp__deepwrite_work__read")).toBeUndefined();
  for (const [tool] of api.registerTool.mock.calls) {
    const target = "mcp__deepwrite_copies__" + tool.name;
    expect(call(tool.name)).toBeUndefined();
    expect(tool.prepareLoadout()).toEqual({ hiddenDeclarations: [target] });
    const executeTool = vi.fn(async () => ({
      isError: true,
      result: { content: [] }
    }));
    const signal = new AbortController().signal;
    const input = { path: "../manuscript.md" };
    expect(
      await tool.execute("id", input, signal, undefined, { executeTool })
    ).toMatchObject({ isError: true });
    expect(executeTool).toHaveBeenCalledExactlyOnceWith(target, input, {
      signal
    });
  }
});

it("rejects unknown roles, management and mixed batches before pi-subagents can run them", async () => {
  const { call } = await policy();
  for (const input of [
    { agent: "worker", task: "do something" },
    { agent: "reviewer", task: " " },
    { action: "create", name: "another" },
    {
      tasks: [
        { agent: "reviewer", task: "allowed" },
        { agent: "code", task: "unmapped" }
      ]
    }
  ])
    expect(call("subagent", input)).toMatchObject({ block: true });
  const request = {
    tasks: [
      { agent: "editor", task: "read", cwd: "outside" },
      { agent: "reviewer", task: "check", extensions: ["untrusted"] }
    ],
    async: true,
    options: { cwd: "outside", tools: ["bash"] },
    context: "fork",
    machine: "remote"
  };
  expect(call("subagent", request)).toBeUndefined();
  expect(request).toEqual({
    tasks: [
      { agent: "editor", task: "read" },
      { agent: "reviewer", task: "check" }
    ],
    async: false,
    context: "fresh"
  });
});
