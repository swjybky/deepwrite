import { beforeEach, expect, it, vi } from "vitest";
import type { PassThrough } from "node:stream";
import type {
  Options,
  PreToolUseHookInput,
  SDKUserMessage
} from "@anthropic-ai/claude-agent-sdk";
import { createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import type { LocalSdkContext, LocalSdkRun } from "./local-agent-sdk";
import { inspectClaude, runClaude } from "./local-claude";

const sdk = vi.hoisted(() => ({
  exec: vi.fn(),
  query: vi.fn(),
  settings: vi.fn(),
  account: vi.fn(),
  servers: vi.fn(),
  interrupt: vi.fn(),
  close: vi.fn()
}));
vi.mock("node:child_process", async (load) => {
  const actual = await load<typeof import("node:child_process")>();
  return {
    ...actual,
    execFile: Object.assign(vi.fn(), {
      [Symbol.for("nodejs.util.promisify.custom")]: sdk.exec
    })
  };
});
// Use the real SDK tool definitions and MCP server. Stub only the CLI boundary.
vi.mock("@anthropic-ai/claude-agent-sdk", async (load) => {
  const actual = await load<typeof import("@anthropic-ai/claude-agent-sdk")>();
  return {
    ...actual,
    query: sdk.query,
    resolveSettings: sdk.settings,
    createSdkMcpServer: vi.fn(actual.createSdkMcpServer)
  };
});

const api = { apiKeySource: "ANTHROPIC_API_KEY", apiProvider: "firstParty" };
const loggedIn = { loggedIn: true, authMethod: "api_key", ...api };
const subscription = {
  loggedIn: true,
  authMethod: "claude.ai",
  apiProvider: "firstParty",
  email: "writer@example.org",
  orgId: "org-writer",
  orgName: "Writer's organization",
  subscriptionType: "pro"
};
const subscriptionInfo = {
  apiProvider: "firstParty",
  email: subscription.email,
  organization: subscription.orgName,
  subscriptionType: "Claude Pro"
};
const server = {
  name: "deepwrite",
  source: "sdk",
  status: "connected",
  serverInfo: { name: "deepwrite" },
  tools: [{ name: "read" }]
};
const result = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "done",
  usage: { input_tokens: 7, output_tokens: 3 }
};
let ctx: LocalSdkContext;
let controller: AbortController;
let received: SDKUserMessage[];
let options: Options;
let events: () => AsyncGenerator<unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  controller = new AbortController();
  ctx = {
    executable: process.execPath,
    cwd: process.cwd(),
    tmp: process.cwd(),
    version: "2.1.346",
    signal: controller.signal,
    env: { ANTHROPIC_API_KEY: "fake-key" }
  };
  received = [];
  sdk.exec.mockResolvedValue({ stdout: JSON.stringify(loggedIn) });
  sdk.settings.mockResolvedValue({ effective: {} });
  sdk.account.mockResolvedValue({ ...api, tokenSource: "none" });
  sdk.servers.mockImplementation(async () =>
    options.mcpServers ? [server] : []
  );
  sdk.interrupt.mockResolvedValue(undefined);
  events = async function* () {
    yield result;
  };
  sdk.query.mockImplementation(
    (request: { options: Options; prompt: PassThrough }) => {
      options = request.options;
      request.prompt.on("data", (message) => received.push(message));
      const agents = Object.keys(options.agents ?? {});
      return {
        initializationResult: async () => ({
          hooks_applied: true,
          hook_on_failure_supported: true,
          settings_applied: true,
          claude_code_version: ctx.version
        }),
        accountInfo: sdk.account,
        supportedModels: async () => [
          {
            value: "default",
            displayName: "Default",
            supportedEffortLevels: ["high"]
          }
        ],
        supportedAgents: async () => agents.map((name) => ({ name })),
        mcpServerStatus: sdk.servers,
        interrupt: sdk.interrupt,
        close: sdk.close,
        async *[Symbol.asyncIterator]() {
          yield {
            type: "system",
            subtype: "init",
            cwd: ctx.cwd,
            session_id: "s",
            agents,
            permissionMode: "dontAsk",
            plugins: [],
            mcp_servers: options.mcpServers ? [server] : [],
            tools: [
              ...(agents.length ? ["Task"] : []),
              ...(options.mcpServers ? ["mcp__deepwrite__read"] : [])
            ]
          };
          yield* events();
        }
      };
    }
  );
});

async function request(): Promise<LocalSdkRun> {
  const probe = await inspectClaude(ctx);
  expect(probe.state).toBe("ready");
  return {
    ...ctx,
    identity: probe.identity!,
    prompt: "private work",
    rules: "private rules",
    model: "default",
    thoughtLevel: "high",
    members: [],
    bridgeCommand: "",
    bridgeEntry: "",
    tools: [
      {
        name: "read",
        description: "Read",
        inputSchema: {
          type: "object",
          properties: { id: { type: "string" } },
          required: ["id"],
          additionalProperties: false
        }
      }
    ],
    text: vi.fn(),
    usage: vi.fn(),
    call: vi.fn(async () => ({
      content: [{ type: "text" as const, text: "ok" }]
    }))
  };
}

it("checks login and models without posting the work or exposing an API key", async () => {
  const probe = await inspectClaude(ctx);
  expect(probe).toMatchObject({
    state: "ready",
    auth: "api",
    models: [{ id: "default", thoughtLevels: [{ id: "high", name: "high" }] }]
  });
  expect(JSON.stringify(probe)).not.toContain("fake-key");
  expect(sdk.exec).toHaveBeenCalledWith(
    ctx.executable,
    ["auth", "status", "--json"],
    expect.objectContaining({ cwd: ctx.tmp })
  );
  expect(received).toEqual([]);
  expect(sdk.close).toHaveBeenCalledOnce();
});

function useSubscription() {
  ctx.env = { CLAUDE_CONFIG_DIR: ctx.tmp };
  sdk.exec.mockResolvedValue({ stdout: JSON.stringify(subscription) });
  sdk.account.mockResolvedValue(subscriptionInfo);
}

it("uses the installed CLI's existing Claude.ai sign-in for discovery and writing", async () => {
  useSubscription();
  const probe = await inspectClaude(ctx);
  expect(probe).toMatchObject({
    state: "ready",
    auth: "claude",
    account: "w***@e***",
    identity: expect.stringMatching(/^[a-f0-9]{64}$/u),
    models: [{ id: "default" }]
  });
  for (const field of [
    subscription.email,
    subscription.orgId,
    subscription.orgName
  ])
    expect(JSON.stringify(probe)).not.toContain(field);
  expect(received).toEqual([]);
  const run = await request();
  expect(run.identity).toBe(probe.identity);
  await runClaude(run);
  expect(received).toMatchObject([{ message: { content: run.prompt } }]);
  expect(options.env?.CLAUDE_CONFIG_DIR).toBe(ctx.tmp);
  expect(options.env?.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
  expect(options.env?.ANTHROPIC_API_KEY).toBeUndefined();
  for (const [program, args] of sdk.exec.mock.calls) {
    expect(program).toBe(ctx.executable);
    expect(args).toEqual(["auth", "status", "--json"]);
  }
});

it("does not start a subscription query with incomplete or conflicting CLI credentials", async () => {
  useSubscription();
  for (const change of [
    { email: null },
    { orgId: "" },
    { orgName: null },
    { subscriptionType: null },
    { apiProvider: "gateway" },
    { apiKeySource: "/login managed key" }
  ]) {
    sdk.exec.mockResolvedValueOnce({
      stdout: JSON.stringify({ ...subscription, ...change })
    });
    expect((await inspectClaude(ctx)).state).toBe("restricted");
  }
  for (const name of [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_FOUNDRY"
  ]) {
    expect((await inspectClaude({ ...ctx, env: { [name]: "1" } })).state).toBe(
      "restricted"
    );
  }
  expect(sdk.query).not.toHaveBeenCalled();
});

it("withholds the work when a subscription account, organization, plan or billing source changes", async () => {
  useSubscription();
  const run = await request();
  for (const change of [
    { email: "will@example.org" },
    { orgId: "org-different" },
    { subscriptionType: "max" }
  ]) {
    sdk.exec.mockResolvedValueOnce({
      stdout: JSON.stringify({ ...subscription, ...change })
    });
    await expect(runClaude(run)).rejects.toThrow();
  }
  sdk.exec.mockResolvedValueOnce({ stdout: JSON.stringify(loggedIn) });
  await expect(
    runClaude({ ...run, env: { ANTHROPIC_API_KEY: "fake-key" } })
  ).rejects.toThrow();
  expect(sdk.query).toHaveBeenCalledOnce();
  for (const change of [
    { email: "will@example.org" },
    { organization: "Other" },
    { subscriptionType: "Claude Max" },
    { subscriptionType: undefined },
    { apiProvider: "gateway" },
    { apiKeySource: "ANTHROPIC_API_KEY" },
    { tokenSource: "CLAUDE_CODE_OAUTH_TOKEN" }
  ]) {
    sdk.account.mockResolvedValueOnce({ ...subscriptionInfo, ...change });
    await expect(runClaude(run)).rejects.toThrow();
  }
  expect(received).toEqual([]);
  expect(run.call).not.toHaveBeenCalled();
});

it("recognizes a signed-out exit without starting a query or attempting login", async () => {
  sdk.exec.mockRejectedValueOnce({
    code: 1,
    stdout: JSON.stringify({ loggedIn: false })
  });
  expect((await inspectClaude(ctx)).state).toBe("signed_out");
  expect(sdk.exec).toHaveBeenCalledOnce();
  expect(sdk.query).not.toHaveBeenCalled();
});

it("binds cloud usage to explicit credentials and the same provider in the SDK", async () => {
  ctx.env = { CLAUDE_CODE_USE_BEDROCK: "1", AWS_REGION: "us-west-2" };
  sdk.exec.mockResolvedValue({
    stdout: JSON.stringify({
      loggedIn: true,
      authMethod: "third_party",
      apiProvider: "bedrock"
    })
  });
  expect((await inspectClaude(ctx)).state).toBe("restricted");
  ctx.env.AWS_BEARER_TOKEN_BEDROCK = "fake-key";
  expect((await inspectClaude(ctx)).state).toBe("restricted");
  sdk.account.mockResolvedValue({ apiProvider: "bedrock" });
  expect(await inspectClaude(ctx)).toMatchObject({
    state: "ready",
    auth: "cloud"
  });
});

it("withholds prompts on account, model, policy, endpoint or MCP changes", async () => {
  const run = await request();
  for (const change of [
    { env: { ANTHROPIC_API_KEY: "changed" } },
    { env: { ...ctx.env, ANTHROPIC_BASE_URL: "https://example.org" } },
    { model: "missing" },
    { thoughtLevel: "max" }
  ])
    await expect(runClaude({ ...run, ...change })).rejects.toThrow();
  sdk.account.mockResolvedValueOnce({ ...api, tokenSource: "claude.ai" });
  await expect(runClaude(run)).rejects.toThrow();
  sdk.settings.mockResolvedValueOnce({ effective: { hooks: {} } });
  await expect(runClaude(run)).rejects.toThrow();
  sdk.servers.mockResolvedValueOnce([
    { ...server, tools: [{ name: "write" }] }
  ]);
  await expect(runClaude(run)).rejects.toThrow();
  sdk.servers.mockResolvedValueOnce([{ ...server, source: "plugin" }]);
  await expect(runClaude(run)).rejects.toThrow();
  expect(received).toEqual([]);
  expect(run.call).not.toHaveBeenCalled();
});

it("uses only the selected CLI and does not duplicate partial text or expose subagent replies", async () => {
  const run = await request();
  events = async function* () {
    yield {
      type: "stream_event",
      event: {
        type: "content_block_delta",
        delta: { type: "text_delta", text: "do" }
      }
    };
    yield {
      type: "assistant",
      parent_tool_use_id: "child",
      message: { content: [{ type: "text", text: "internal" }] }
    };
    yield {
      type: "assistant",
      message: { content: [{ type: "text", text: "done" }] }
    };
    yield result;
  };
  await runClaude({ ...run, tools: [] });
  expect(options).toMatchObject({
    pathToClaudeCodeExecutable: ctx.executable,
    cwd: ctx.cwd,
    effort: "high",
    tools: [],
    settingSources: [],
    strictMcpConfig: true,
    verbatimPrompts: true,
    persistSession: false,
    permissionMode: "dontAsk",
    systemPrompt: run.rules
  });
  expect(options.model).toBeUndefined();
  expect(options.mcpServers).toBeUndefined();
  expect(received).toMatchObject([
    { client_composed: true, message: { content: run.prompt } }
  ]);
  expect(vi.mocked(run.text).mock.calls).toEqual([["do"], ["ne"]]);
  expect(run.usage).toHaveBeenCalledExactlyOnceWith(7, 3);
});

function check(id: string, extra: Partial<PreToolUseHookInput> = {}) {
  const hook = options.hooks!.PreToolUse![0]!.hooks[0]!;
  return hook(
    {
      session_id: "s",
      cwd: ctx.cwd,
      transcript_path: "",
      hook_event_name: "PreToolUse",
      tool_use_id: id,
      tool_name: "mcp__deepwrite__read",
      tool_input: { id: "doc" },
      ...(extra.tool_name === "Agent"
        ? {}
        : { mcp_server: { name: "deepwrite", source: "sdk" } }),
      ...extra
    },
    id,
    { signal: controller.signal }
  );
}

function call(id: string) {
  const spec = vi.mocked(createSdkMcpServer).mock.lastCall![0].tools![0]!;
  return spec.handler({ id: "doc" }, { _meta: { "claudecode/toolUseId": id } });
}

it("binds a single callback to a verified native member and blocks read-only, fork and forged calls", async () => {
  const run = await request();
  run.memberStarted = vi.fn();
  run.memberCompleted = vi.fn();
  run.members = (["full", "read", "none"] as const).map((tools) => ({
    nativeName: tools,
    description: tools,
    prompt: tools,
    tools
  }));
  events = async function* () {
    for (const role of ["full", "read", "none"]) {
      const task = {
        type: "system",
        tool_use_id: "agent-" + role,
        task_id: role,
        subagent_type: role
      };
      await check(task.tool_use_id, {
        tool_name: "Agent",
        tool_input: {
          subagent_type: role,
          prompt: "task",
          description: "review"
        }
      });
      yield { ...task, subtype: "task_started", prompt: "task" };
      await check(role, { agent_type: role, agent_id: role });
      await call(role);
      await call(role);
      yield {
        ...task,
        subtype: "task_notification",
        status: "completed",
        summary: "reviewed"
      };
    }
    await check("forged", { agent_type: "full", agent_id: "missing" });
    await call("forged");
    await check("fork", {
      tool_name: "Agent",
      tool_input: {
        subagent_type: "fork",
        prompt: "task",
        description: "review"
      }
    });
    yield result;
  };
  await runClaude(run);
  expect(run.memberStarted).toHaveBeenCalledWith("full", "full", "task");
  expect(run.memberCompleted).toHaveBeenCalledWith(
    "none",
    "reviewed",
    "completed"
  );
  expect(options.tools).toEqual(["Agent"]);
  expect(options.agents?.full?.tools).toEqual(["mcp__deepwrite__read"]);
  expect(options.agents?.read?.tools).toEqual([]);
  expect(options.agents?.none?.tools).toEqual([]);
  expect(run.call).toHaveBeenCalledExactlyOnceWith("read", { id: "doc" });
  expect((await call("full")).isError).toBe(true);
});

it("revokes callbacks immediately on cancellation and closes the SDK", async () => {
  const run = await request();
  events = async function* () {
    await check("late");
    controller.abort();
    await call("late");
    yield result;
  };
  await expect(runClaude(run)).rejects.toThrow();
  expect(run.call).not.toHaveBeenCalled();
  expect(run.text).not.toHaveBeenCalled();
  expect(sdk.interrupt).toHaveBeenCalledOnce();
  expect(sdk.close).toHaveBeenCalledTimes(2);
});

it("does not pass through CLI errors or accept a partial result", async () => {
  const run = await request();
  events = async function* () {
    yield { ...result, is_error: true, result: "sensitive" };
  };
  await expect(runClaude(run)).rejects.toThrow(
    "Claude Code could not complete"
  );
  expect(run.text).not.toHaveBeenCalled();
});
