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
  usage: vi.fn(),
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
let members: string[];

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
  members = [];
  sdk.exec.mockResolvedValue({ stdout: JSON.stringify(loggedIn) });
  sdk.settings.mockResolvedValue({ effective: {} });
  sdk.account.mockResolvedValue({ ...api, tokenSource: "none" });
  sdk.usage.mockResolvedValue({
    rate_limits_available: false,
    rate_limits: null
  });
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
      // The CLI finds the members in the book's own folder.
      const agents = members;
      return {
        initializationResult: async () => ({
          hooks_applied: true,
          hook_on_failure_supported: true,
          settings_applied: true,
          claude_code_version: ctx.version
        }),
        accountInfo: sdk.account,
        usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: sdk.usage,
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
              ...(options.mcpServers
                ? server.tools.map((tool) => "mcp__deepwrite__" + tool.name)
                : [])
            ]
          };
          yield* events();
        }
      };
    }
  );
});

/** The real CLI reads a run's members from the book's folder. */
function startClaude(run: LocalSdkRun) {
  members = run.members.map((member) => member.nativeName);
  server.tools = run.tools.map(({ name }) => ({ name }));
  return runClaude(run);
}

async function request(): Promise<LocalSdkRun> {
  const probe = await inspectClaude(ctx);
  expect(probe.state).toBe("ready");
  return {
    ...ctx,
    identity: probe.identity!,
    prompt: "private work",
    rules: "private rules",
    skills: [],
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
  expect(sdk.usage).not.toHaveBeenCalled();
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

const planUsage = {
  subscription_type: "pro",
  rate_limits_available: true,
  session: { total_cost_usd: 1000 }
};

it("reads /usage on verified subscription probes only and exposes remaining windows", async () => {
  useSubscription();
  sdk.usage.mockResolvedValueOnce({
    ...planUsage,
    rate_limits: {
      limits: [
        { kind: "session", percent: 0, resets_at: null },
        {
          kind: "weekly_all",
          percent: 40,
          percent_precise: 39.3,
          resets_at: "2026-12-18T07:59:59.982390+00:00"
        },
        {
          kind: "weekly_scoped",
          percent: 100,
          percent_precise: 99.7,
          scope: { model: { display_name: "Opus" } }
        },
        {
          kind: "weekly_scoped",
          percent: 10,
          scope: { surface: { display_name: "Cowork" } }
        },
        { kind: "unknown", percent: 10 }
      ],
      five_hour: { utilization: 90 },
      extra_usage: { is_enabled: true, utilization: 80 }
    }
  });
  const probe = await inspectClaude(ctx);
  expect(probe.limits).toEqual([
    { name: "5h", remaining: 100 },
    { name: "7d", remaining: 60.7, resetsAt: "2026-12-18T07:59:59.982Z" },
    { name: "7d", scope: "Opus", remaining: 0 },
    { name: "7d", scope: "Cowork", remaining: 90 }
  ]);
  expect(sdk.usage).toHaveBeenCalledExactlyOnceWith({ skipBehaviors: true });
  expect(options.env).toMatchObject({
    DISABLE_TELEMETRY: "1",
    DISABLE_ERROR_REPORTING: "1"
  });
  expect(options.env?.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBeUndefined();
  expect(received).toEqual([]);
  const run = await request();
  sdk.usage.mockClear();
  await startClaude(run);
  expect(options.env?.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBe("1");
  expect(sdk.usage).not.toHaveBeenCalled();
});

it("handles named /usage windows without duplicate models, invented resets or invalid percentages", async () => {
  useSubscription();
  sdk.usage.mockResolvedValueOnce({
    ...planUsage,
    rate_limits: {
      five_hour: { utilization: 45, resets_at: "invalid" },
      seven_day: { utilization: null },
      model_scoped: [
        { display_name: "Opus", utilization: 24, utilization_precise: 23.6 },
        { display_name: "Fable", utilization: 120 },
        { display_name: "secret@example.org", utilization: 5 }
      ],
      seven_day_opus: { utilization: 35 },
      seven_day_sonnet: { utilization: -1 },
      seven_day_oauth_apps: { utilization: 40 }
    }
  });
  expect((await inspectClaude(ctx)).limits).toEqual([
    { name: "5h", remaining: 55 },
    { name: "7d", scope: "Opus", remaining: 76.4 },
    { name: "7d", scope: "OAuth", remaining: 60 }
  ]);
});

it("keeps model discovery usable if /usage is unavailable, stale or blocked", async () => {
  useSubscription();
  const limits = { five_hour: { utilization: 10 } };
  sdk.usage
    .mockRejectedValueOnce(new Error("private error"))
    .mockResolvedValueOnce({ ...planUsage, rate_limits: null })
    .mockResolvedValueOnce({
      ...planUsage,
      rate_limits: limits,
      subscription_type: "max"
    })
    .mockResolvedValueOnce({
      ...planUsage,
      rate_limits: limits,
      rate_limits_available: false
    });
  for (let i = 0; i < 4; i++) {
    const probe = await inspectClaude(ctx);
    expect(probe).toMatchObject({
      state: "ready",
      limits: [],
      models: [{ id: "default" }]
    });
  }
  ctx.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
  const optedOut = await inspectClaude(ctx);
  expect(optedOut.state).toBe("ready");
  expect(optedOut.limits).toBeUndefined();
  expect(options.env?.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBe("1");
  delete ctx.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC;
  sdk.account.mockResolvedValueOnce({
    ...subscriptionInfo,
    email: "another@example.org"
  });
  expect((await inspectClaude(ctx)).state).toBe("restricted");
  expect(sdk.usage).toHaveBeenCalledTimes(4);
  expect(received).toEqual([]);
});

it("bounds slow usage requests and closes the probe without sending a message", async () => {
  useSubscription();
  vi.useFakeTimers();
  try {
    sdk.usage.mockReturnValueOnce(new Promise(() => {}));
    const probe = inspectClaude(ctx);
    await vi.advanceTimersByTimeAsync(5100);
    expect(await probe).toMatchObject({ state: "ready", limits: [] });
    expect(sdk.close).toHaveBeenCalledOnce();
    expect(received).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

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
  await startClaude(run);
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
    await expect(startClaude(run)).rejects.toThrow();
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
    await expect(startClaude(run)).rejects.toThrow();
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
  await expect(startClaude(run)).rejects.toThrow();
  sdk.settings.mockResolvedValueOnce({ effective: { hooks: {} } });
  await expect(startClaude(run)).rejects.toThrow();
  sdk.servers.mockResolvedValueOnce([
    { ...server, tools: [{ name: "write" }] }
  ]);
  await expect(startClaude(run)).rejects.toThrow();
  sdk.servers.mockResolvedValueOnce([{ ...server, source: "plugin" }]);
  await expect(startClaude(run)).rejects.toThrow();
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
    settingSources: ["project"],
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
      ...(extra.tool_name === "Agent" || extra.tool_name === "Task"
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

it("binds a single callback to a verified native member and blocks fork and forged calls", async () => {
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
  await startClaude(run);
  expect(run.memberStarted).toHaveBeenCalledWith("full", "full", "task");
  expect(run.memberCompleted).toHaveBeenCalledWith(
    "none",
    "reviewed",
    "completed"
  );
  expect(options.tools).toEqual(["Agent"]);
  // One call each; repeats are refused.
  expect(vi.mocked(run.call).mock.calls).toEqual([
    ["read", { id: "doc" }, { agentId: "full" }],
    ["read", { id: "doc" }, { agentId: "read" }],
    ["read", { id: "doc" }, { agentId: "none" }]
  ]);
  expect((await call("full")).isError).toBe(true);
});

it("shows a member's own text and waits for background members before finishing", async () => {
  const run = await request();
  const log: unknown[][] = [];
  run.text = (delta) => log.push(["main", delta]);
  run.memberMessage = (...args) => log.push(["says", ...args]);
  run.memberThinking = (...args) => log.push(["thinks", ...args]);
  run.memberCompleted = (...args) => log.push(["done", ...args]);
  run.members = [
    { nativeName: "plot", description: "Plot", prompt: "", tools: "full" }
  ];
  const task = {
    type: "system",
    tool_use_id: "agent-plot",
    task_id: "task-plot",
    subagent_type: "plot"
  };
  const idle = {
    type: "system",
    subtype: "session_state_changed",
    state: "idle"
  };
  const main = (text: string) => ({
    type: "assistant",
    parent_tool_use_id: null,
    message: { content: [{ type: "text", text }] }
  });
  events = async function* () {
    await check("agent-plot", {
      tool_name: "Agent",
      tool_input: { subagent_type: "plot", description: "plan", prompt: "task" }
    });
    yield { ...task, subtype: "task_started", prompt: "task" };
    yield main("已派发");
    yield result;
    yield idle;
    yield {
      type: "assistant",
      parent_tool_use_id: "agent-plot",
      message: {
        content: [
          { type: "thinking", thinking: "先看前文" },
          { type: "text", text: "大纲" }
        ]
      }
    };
    yield {
      ...task,
      subtype: "task_notification",
      status: "completed",
      summary: "大纲"
    };
    yield main("汇总");
    yield result;
    yield idle;
    yield main("late");
  };
  await startClaude(run);
  expect(log).toEqual([
    ["main", "已派发"],
    ["thinks", "task-plot", "先看前文"],
    ["says", "task-plot", "大纲"],
    ["done", "task-plot", "大纲", "completed"],
    ["main", "\n\n"],
    ["main", "汇总"]
  ]);
  expect(run.usage).toHaveBeenCalledTimes(2);
});

it("reports a member that was still running when the run failed as aborted", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const run = await request();
  run.memberCompleted = vi.fn();
  run.members = [
    { nativeName: "plot", description: "Plot", prompt: "", tools: "full" }
  ];
  events = async function* () {
    await check("agent-plot", {
      tool_name: "Agent",
      tool_input: { subagent_type: "plot", description: "plan", prompt: "task" }
    });
    yield {
      type: "system",
      subtype: "task_started",
      tool_use_id: "agent-plot",
      task_id: "task-plot",
      subagent_type: "plot",
      prompt: "task"
    };
    yield { ...result, is_error: true };
  };
  try {
    await expect(startClaude(run)).rejects.toThrow("could not complete");
    expect(run.memberCompleted).toHaveBeenCalledExactlyOnceWith(
      "task-plot",
      "",
      "aborted"
    );
  } finally {
    warn.mockRestore();
  }
});

it("keeps main-agent-only proposal tools off member tool lists", async () => {
  const run = await request();
  const schema = run.tools[0]!.inputSchema;
  run.tools = [
    "read",
    "graph_propose_network",
    "propose_distilled_experience"
  ].map((name) => ({ name, description: name, inputSchema: schema }));
  run.members = [
    { nativeName: "writer", description: "writer", prompt: "", tools: "full" }
  ];
  const decisions: unknown[] = [];
  events = async function* () {
    const task = {
      type: "system",
      tool_use_id: "agent-writer",
      task_id: "writer-1",
      subagent_type: "writer"
    };
    await check(task.tool_use_id, {
      tool_name: "Agent",
      tool_input: { subagent_type: "writer", description: "d", prompt: "p" }
    });
    yield { ...task, subtype: "task_started", prompt: "p" };
    const propose = { tool_name: "mcp__deepwrite__graph_propose_network" };
    decisions.push(
      await check("member", {
        ...propose,
        agent_type: "writer",
        agent_id: "writer-1"
      }),
      await check("main", propose)
    );
    yield {
      ...task,
      subtype: "task_notification",
      status: "completed",
      summary: ""
    };
    yield result;
  };
  await startClaude(run);
  expect(decisions).toEqual([
    expect.objectContaining({ hookSpecificOutput: expect.anything() }),
    {}
  ]);
});

it("revokes callbacks immediately on cancellation and closes the SDK", async () => {
  const run = await request();
  events = async function* () {
    await check("late");
    controller.abort();
    await call("late");
    yield result;
  };
  await expect(startClaude(run)).rejects.toThrow();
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
  await expect(startClaude(run)).rejects.toThrow(
    "Claude Code could not complete"
  );
  expect(run.text).not.toHaveBeenCalled();
});

it("strips harmless AgentInput overrides, rejects isolation, and handles ambient or failed subagent lifecycles", async () => {
  const run = await request();
  run.memberStarted = vi.fn();
  run.memberCompleted = vi.fn();
  run.members = [
    {
      nativeName: "plot",
      description: "Plot",
      prompt: "Plot prompt",
      tools: "full"
    }
  ];
  let sanitized: unknown;
  let legacyAllowed: unknown;
  let isolationDenied: unknown;
  events = async function* () {
    // Ambient housekeeping tasks without a delegation must not abort the run.
    yield {
      type: "system",
      subtype: "task_started",
      task_id: "ambient-1",
      description: "housekeeping",
      ambient: true
    };
    yield {
      type: "system",
      subtype: "task_notification",
      task_id: "ambient-1",
      status: "completed",
      output_file: "",
      summary: "",
      ambient: true
    };
    // Opus may emit optional AgentInput fields such as model/name/effort/mode.
    sanitized = await check("agent-1", {
      tool_name: "Agent",
      tool_input: {
        subagent_type: "plot",
        description: "outline",
        prompt: "write outline",
        model: "opus",
        effort: "high",
        name: "plot-worker",
        team_name: "default",
        mode: "dontAsk",
        run_in_background: false
      }
    });
    yield {
      type: "system",
      subtype: "task_started",
      tool_use_id: "agent-1",
      task_id: "task-1",
      subagent_type: "plot",
      prompt: "write outline"
    };
    yield {
      type: "system",
      subtype: "task_notification",
      tool_use_id: "agent-1",
      task_id: "task-1",
      status: "failed",
      output_file: "",
      summary: "transient failure"
    };
    // Legacy Task tool name with a pre-start tool_result error must clear pending delegation.
    legacyAllowed = await check("agent-2", {
      tool_name: "Task",
      tool_input: {
        subagent_type: "plot",
        description: "retry",
        prompt: "retry outline"
      }
    });
    yield {
      type: "user",
      parent_tool_use_id: null,
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "agent-2",
            is_error: true,
            content: "could not spawn"
          }
        ]
      }
    };
    // Isolation overrides must still be denied.
    isolationDenied = await check("agent-3", {
      tool_name: "Agent",
      tool_input: {
        subagent_type: "plot",
        description: "escaped",
        prompt: "escape",
        isolation: "worktree"
      }
    });
    yield result;
  };
  await startClaude(run);
  expect(sanitized).toEqual({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "allow",
      updatedInput: {
        subagent_type: "plot",
        description: "outline",
        prompt: "write outline",
        run_in_background: true
      }
    }
  });
  expect(legacyAllowed).toMatchObject({
    hookSpecificOutput: { permissionDecision: "allow" }
  });
  expect(isolationDenied).toMatchObject({
    hookSpecificOutput: { permissionDecision: "deny" }
  });
  expect(run.memberStarted).toHaveBeenCalledExactlyOnceWith(
    "task-1",
    "plot",
    "write outline"
  );
  expect(run.memberCompleted).toHaveBeenCalledExactlyOnceWith(
    "task-1",
    "",
    "error"
  );
});

it("still fails closed when an approved Agent succeeds without task_started", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    const run = await request();
    run.members = [
      {
        nativeName: "plot",
        description: "Plot",
        prompt: "Plot prompt",
        tools: "full"
      }
    ];
    events = async function* () {
      await check("agent-untracked", {
        tool_name: "Agent",
        tool_input: {
          subagent_type: "plot",
          description: "outline",
          prompt: "write outline"
        }
      });
      yield {
        type: "user",
        parent_tool_use_id: null,
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "agent-untracked",
              is_error: false,
              content: "bypassed"
            }
          ]
        }
      };
      yield result;
    };
    await expect(startClaude(run)).rejects.toThrow(
      "Claude Code could not complete"
    );
    expect(warn).toHaveBeenCalledWith(
      "[local-claude] run failed:",
      "Incomplete Claude Code run."
    );
  } finally {
    warn.mockRestore();
  }
});
