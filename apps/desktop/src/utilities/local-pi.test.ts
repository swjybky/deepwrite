import {
  appendFile,
  mkdir,
  readdir,
  readFile,
  rm,
  rmdir,
  stat,
  utimes,
  writeFile
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mcpText } from "./antigravity-mcp";
import type { LocalSdkContext, LocalSdkRun } from "./local-agent-sdk";
import { piEvents, PiAuthError } from "./local-pi-events";
import { piFixture } from "./local-pi-rpc.test-support";
import { inspectPi, runPi } from "./local-pi";

let ctx: LocalSdkContext;
let cancel: AbortController;
let agent: string;
let original: string;
beforeEach(async () => {
  cancel = new AbortController();
  ctx = await piFixture(cancel.signal);
  agent = ctx.env.PI_CODING_AGENT_DIR!;
  await mkdir(join(agent, "extensions"));
  await writeFile(
    join(agent, "settings.json"),
    '{"packages":["npm:personal"]}'
  );
  await writeFile(join(agent, "models.json"), '{"providers":{}}');
  await writeFile(join(agent, "mcp.json"), '{"mcpServers":{"user":{}}}');
  await writeFile(join(ctx.tmp, "AGENTS.md"), "Untrusted project");
  const jwt = Buffer.from(
    JSON.stringify({ email: "test@example.org" })
  ).toString("base64url");
  original = JSON.stringify({
    unrelated: { type: "api_key", key: "never-share-this-key" },
    "openai-codex": {
      type: "oauth",
      accountId: "sensitive",
      access: "x." + jwt + ".y",
      refresh: "do-not-expose",
      expires: Date.now() + 60 * 60_000
    }
  });
  await writeFile(join(agent, "auth.json"), original);
});
afterEach(async () => {
  cancel.abort();
  await rm(ctx.tmp, { recursive: true, force: true, maxRetries: 3 });
});
const reviewer = {
  nativeName: "reviewer",
  description: "审阅助手 — 核查时序",
  prompt: "Check the time",
  tools: "full" as const
};
async function fixture(scenario = ""): Promise<LocalSdkRun> {
  const probe = await inspectPi(ctx);
  return {
    ...ctx,
    env: { ...ctx.env, SCENARIO: scenario },
    model: "openai-codex/gpt",
    thoughtLevel: "low",
    identity: probe.identity!,
    bridgeCommand: process.execPath,
    bridgeEntry: "offline-bridge",
    piSubagentsPath: "only-mapped-subagents",
    members: scenario === "team" ? [reviewer] : [],
    rules: "Use the writing tools.",
    skills: [],
    prompt: "/quit\n#审阅助手 请复核",
    tools: ["read", "edit", "graph_propose_map"].map((name) => ({
      name,
      description: name,
      inputSchema: { type: "object" }
    })),
    call: vi.fn(async () => mcpText("done")),
    text: vi.fn(),
    usage: vi.fn(),
    memberStarted: vi.fn(),
    memberMessage: vi.fn(),
    memberToolStarted: vi.fn(),
    memberToolCompleted: vi.fn(),
    memberUsage: vi.fn(),
    memberTaskUpdated: vi.fn(),
    memberCompleted: vi.fn()
  };
}
async function checkClean() {
  expect(await readFile(join(agent, "auth.json"), "utf8")).toBe(original);
  expect(
    (await readdir(ctx.tmp)).filter((name) => name.startsWith("dw-"))
  ).toEqual([]);
}
it("discovers provider/model ids and per-model reasoning levels with no global extensions or credential leaks", async () => {
  const probe = await inspectPi(ctx);
  expect(probe).toMatchObject({
    state: "ready",
    account: "t***@e***",
    auth: "openai-codex",
    proxyTargets: {
      "openai-codex/gpt": "https://chatgpt.com/",
      "inhouse/api/plain": "https://relay.inhouse.example:8443/"
    },
    models: [
      {
        id: "openai-codex/gpt",
        name: "openai-codex / GPT",
        thoughtLevels: [{ id: "off" }, { id: "low" }, { id: "xhigh" }],
        defaultThoughtLevel: "low"
      },
      { id: "inhouse/api/plain", thoughtLevels: [] }
    ]
  });
  expect(JSON.stringify(probe)).not.toMatch(
    /sensitive|do-not-expose|example\.org/u
  );
  expect(await readFile(ctx.env.TRACE!, "utf8")).toBe(
    "get_available_models\nset_model\nget_available_thinking_levels\nget_state\n"
  );
  await checkClean();
});
it("returns signed_out for an empty Pi catalog", async () => {
  ctx.env.SCENARIO = "empty";
  expect(await inspectPi(ctx)).toEqual({ state: "signed_out", models: [] });
});
it("skips rejected and substituted reasoning models without losing the rest of the catalog", async () => {
  ctx.env.SCENARIO = "stale-model";
  const { models } = await inspectPi(ctx);
  expect(models.map(({ id }) => id)).toEqual([
    "openai-codex/gpt",
    "inhouse/api/plain"
  ]);
  await checkClean();
});
it("streams assistant text only, connects to the writing host, and cleans up the single-agent session", async () => {
  const run = await fixture();
  await runPi(run);
  expect(run.text).toHaveBeenCalledExactlyOnceWith("雾港\u2028来信\u2029");
  expect(run.usage).toHaveBeenCalledWith(9, 5);
  expect(run.call).toHaveBeenCalledWith("read", { id: "intro" }, "main");
  expect(run.call).toHaveBeenCalledWith("edit", { id: "intro" }, "main");
  expect(run.memberStarted).not.toHaveBeenCalled();
  await checkClean();
});
it("runs an OAuth provider from a runtime directory as long as the one on macOS", async () => {
  const run = await fixture();
  // ~/Library/Application Support/@deepwrite/desktop-dev/antigravity/tmp
  run.tmp = join(ctx.tmp, "t".repeat(Math.max(1, 79 - ctx.tmp.length)));
  await mkdir(run.tmp);
  await runPi(run);
  expect(run.text).toHaveBeenCalled();
  expect(await readdir(run.tmp)).toEqual([]);
});
it.skipIf(process.platform === "win32")(
  "falls back to a short private socket directory for long Chinese runtime paths and cleans up after the run",
  async () => {
    const run = await fixture();
    const socketLog = join(ctx.tmp, "sockets.json");
    run.env.SOCKET_LOG = socketLog;
    run.tmp = join(
      ctx.tmp,
      "用户写作目录_中文长用户名路径测试",
      "深写桌面端配置目录",
      "antigravity",
      "tmp"
    );
    await mkdir(run.tmp, { recursive: true });
    expect(
      Buffer.byteLength(join(run.tmp, `dw-${"0".repeat(16)}`), "utf8")
    ).toBeGreaterThan(103);

    await runPi(run);
    expect(run.text).toHaveBeenCalled();

    const sockets = JSON.parse(await readFile(socketLog, "utf8")) as {
      auth: string;
      work: string;
    };
    for (const endpoint of [sockets.auth, sockets.work]) {
      expect(Buffer.byteLength(endpoint, "utf8")).toBeLessThanOrEqual(103);
      expect(dirname(endpoint)).not.toBe(run.tmp);
      await expect(stat(endpoint)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(stat(dirname(endpoint))).rejects.toMatchObject({
        code: "ENOENT"
      });
    }
    expect(await readdir(run.tmp)).toEqual([]);
  }
);
it.each(["refresh", "refresh-error", "refresh-other-account"])(
  "refreshes only the selected expired ChatGPT credential and rejects mismatched accounts (%s)",
  async (scenario) => {
    const profile = JSON.parse(original);
    profile["openai-codex"].expires = Date.now() - 1000;
    original = JSON.stringify(profile);
    const path = join(agent, "auth.json");
    await writeFile(path, original);
    const run = await fixture(scenario);
    expect(await readFile(path, "utf8")).toBe(original);
    if (scenario === "refresh") {
      await runPi(run);
      expect(run.call).toHaveBeenCalled();
    } else {
      await expect(runPi(run)).rejects.toBeInstanceOf(PiAuthError);
      expect(run.call).not.toHaveBeenCalled();
    }
    const stored = JSON.parse(await readFile(path, "utf8"));
    expect(stored.unrelated).toEqual(profile.unrelated);
    expect(stored["openai-codex"].refresh).toBe(
      scenario === "refresh" ? "new-private-refresh" : "do-not-expose"
    );
    expect(
      (await readdir(ctx.tmp)).filter((name) => name.startsWith("dw-"))
    ).toEqual([]);
  }
);
it("refreshes a selected non-OpenAI OAuth provider in Pi's source store", async () => {
  const profile = JSON.parse(original);
  profile["github-copilot"] = {
    type: "oauth",
    access: "old-github-access",
    refresh: "github-private-refresh",
    expires: Date.now() - 1000
  };
  original = JSON.stringify(profile);
  const path = join(agent, "auth.json");
  await writeFile(path, original);
  const run = await fixture("refresh-github");
  run.model = "github-copilot/gpt";
  await runPi(run);
  const stored = JSON.parse(await readFile(path, "utf8"));
  expect(stored["github-copilot"].access).toBe("new-access");
  expect(stored["openai-codex"]).toEqual(profile["openai-codex"]);
  expect(stored.unrelated).toEqual(profile.unrelated);
  // The same selection and probe identity must remain usable after rotation.
  const transitions = await readFile(
    join(ctx.tmp, ".pi-identity-transitions.json"),
    "utf8"
  );
  expect(transitions).not.toMatch(
    /github-private-refresh|new-private-refresh|new-access/u
  );
  vi.resetModules();
  const { runPi: restartedUtility } = await import("./local-pi");
  await restartedUtility(run);
});

it("rejects an account change after probing an OAuth provider without accountId", async () => {
  const profile = JSON.parse(original);
  profile["github-copilot"] = {
    type: "oauth",
    access: "first-account-access",
    refresh: "first-account-refresh",
    expires: Date.now() + 60 * 60_000
  };
  original = JSON.stringify(profile);
  const path = join(agent, "auth.json");
  await writeFile(path, original);
  const run = await fixture();
  run.model = "github-copilot/gpt";
  profile["github-copilot"].access = "second-account-access";
  profile["github-copilot"].refresh = "second-account-refresh";
  await writeFile(path, JSON.stringify(profile));
  await expect(runPi(run)).rejects.toThrow("Pi identity changed");
  expect(run.call).not.toHaveBeenCalled();
});

it("keeps an OpenRouter OAuth key with an empty refresh token usable", async () => {
  const profile = JSON.parse(original);
  profile.openrouter = {
    type: "oauth",
    access: "openrouter-key",
    refresh: "",
    expires: Number.MAX_SAFE_INTEGER
  };
  original = JSON.stringify(profile);
  await writeFile(join(agent, "auth.json"), original);
  const run = await fixture("oauth-openrouter");
  run.model = "openrouter/gpt";
  await runPi(run);
  expect(run.call).toHaveBeenCalled();
  await checkClean();
});

it("allows a refreshed short-lived token while retaining its true source expiry", async () => {
  const profile = JSON.parse(original);
  profile["openai-codex"].expires = Date.now() - 1000;
  original = JSON.stringify(profile);
  const path = join(agent, "auth.json");
  await writeFile(path, original);
  const run = await fixture("refresh-short");
  await runPi(run);
  const stored = JSON.parse(await readFile(path, "utf8"));
  expect(stored["openai-codex"].expires).toBeLessThanOrEqual(
    Date.now() + 60_000
  );
  expect(stored["openai-codex"].expires).toBeGreaterThan(Date.now());
});

it("refreshes a non-OpenAI OAuth credential while Pi is running", async () => {
  const profile = JSON.parse(original);
  profile["github-copilot"] = {
    type: "oauth",
    access: "old-github-access",
    refresh: "github-private-refresh",
    expires: Date.now() + 5 * 60_000 + 1500
  };
  original = JSON.stringify(profile);
  const path = join(agent, "auth.json");
  await writeFile(path, original);
  const run = await fixture("refresh-github-live");
  run.model = "github-copilot/gpt";
  await runPi(run);
  expect(
    JSON.parse(await readFile(path, "utf8"))["github-copilot"].access
  ).toBe("new-access");
  await runPi({ ...run, env: { ...run.env, SCENARIO: "refresh-github" } });
});

it("refreshes a selected OAuth credential again while Pi is running", async () => {
  const profile = JSON.parse(original);
  profile["openai-codex"].expires = Date.now() + 5 * 60_000 + 1500;
  original = JSON.stringify(profile);
  const path = join(agent, "auth.json");
  await writeFile(path, original);
  const run = await fixture("refresh-live");
  await runPi(run);
  expect(JSON.parse(await readFile(path, "utf8"))["openai-codex"].access).toBe(
    "new-access"
  );
});

it("ends a running Pi turn when its OAuth refresh fails", async () => {
  const profile = JSON.parse(original);
  profile["openai-codex"].expires = Date.now() + 5 * 60_000 + 1500;
  original = JSON.stringify(profile);
  const path = join(agent, "auth.json");
  await writeFile(path, original);
  const run = await fixture("refresh-live-error");
  await expect(runPi(run)).rejects.toBeInstanceOf(PiAuthError);
  expect(await readFile(path, "utf8")).toBe(original);
});

it("rechecks the selected account under the source lock before projection", async () => {
  const run = await fixture();
  const path = join(agent, "auth.json");
  await mkdir(path + ".lock");
  const running = runPi(run);
  await delay(150);
  const changed = JSON.parse(original);
  changed["openai-codex"].accountId = "another-account";
  await writeFile(path, JSON.stringify(changed));
  await rmdir(path + ".lock");
  await expect(running).rejects.toBeInstanceOf(PiAuthError);
  expect(run.call).not.toHaveBeenCalled();
});

it("recovers an abandoned Pi credential lock after the stale timeout", async () => {
  const run = await fixture();
  const lock = join(agent, "auth.json.lock");
  await mkdir(lock);
  const stale = new Date(Date.now() - 31_000);
  await utimes(lock, stale, stale);
  await runPi(run);
  expect(run.call).toHaveBeenCalled();
  expect(await readdir(agent)).not.toContain("auth.json.lock");
  await checkClean();
});

it("lets an in-flight token rotation persist before cancellation cleans the profile", async () => {
  const profile = JSON.parse(original);
  profile["openai-codex"].expires = Date.now() - 1000;
  original = JSON.stringify(profile);
  const path = join(agent, "auth.json");
  await writeFile(path, original);
  const run = await fixture("refresh-cancel");
  const running = runPi(run);
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await readFile(ctx.env.TRACE!, "utf8")).includes("refresh-start"))
      break;
    await delay(20);
  }
  expect(await readFile(ctx.env.TRACE!, "utf8")).toContain("refresh-start");
  cancel.abort();
  await expect(running).rejects.toThrow();
  expect(JSON.parse(await readFile(path, "utf8"))["openai-codex"].access).toBe(
    "new-access"
  );
  expect(
    (await readdir(ctx.tmp)).filter((name) => name.startsWith("dw-"))
  ).toEqual([]);
});

it("passes only selected Pi model keys to the actual child process", async () => {
  Object.assign(ctx.env, {
    OPENAI_API_KEY: "test-openai",
    ANTHROPIC_API_KEY: "test-anthropic",
    GEMINI_API_KEY: "test-google"
  });
  const run = await fixture("env");
  await runPi(run);
  expect(run.call).toHaveBeenCalled();
  await checkClean();
});

it("keeps the selected provider key available inside the child process", async () => {
  const profile = JSON.parse(original);
  profile.anthropic = { type: "api_key", key: "$ANTHROPIC_API_KEY" };
  original = JSON.stringify(profile);
  await writeFile(join(agent, "auth.json"), original);
  Object.assign(ctx.env, {
    OPENAI_API_KEY: "test-openai",
    ANTHROPIC_API_KEY: "test-anthropic",
    GEMINI_API_KEY: "test-google"
  });
  const run = await fixture("env-anthropic");
  run.model = "anthropic/gpt";
  await runPi(run);
  expect(run.call).toHaveBeenCalled();
  await checkClean();
});
it("separates main/member MCP callers and projects the member", async () => {
  const run = await fixture("team");
  await runPi(run);
  expect(vi.mocked(run.call).mock.calls).toEqual([
    ["read", { id: "intro" }, "main"],
    ["read", { id: "chapter" }, { agentId: "pi-member" }],
    ["edit", { id: "intro" }, "main"]
  ]);
  expect(run.memberStarted).toHaveBeenCalledWith(
    "call-1-0",
    "reviewer",
    "核对时间"
  );
  expect(run.memberMessage).toHaveBeenCalledExactlyOnceWith(
    "call-1-0",
    "九点半"
  );
  expect(run.memberToolStarted).toHaveBeenCalledExactlyOnceWith(
    "call-1-0",
    "call-1-0-tool-1",
    "read"
  );
  expect(run.memberToolCompleted).toHaveBeenCalledExactlyOnceWith(
    "call-1-0",
    "call-1-0-tool-1",
    false
  );
  expect(run.memberUsage).toHaveBeenCalledWith("call-1-0", 6, 3);
  expect(run.memberTaskUpdated).not.toHaveBeenCalled();
  expect(run.memberCompleted).toHaveBeenCalledExactlyOnceWith(
    "call-1-0",
    "九点半",
    "completed"
  );
  await checkClean();
});
it("refuses changed accounts, model substitutions, missing extensions and authentication failures", async () => {
  const run = await fixture("no-policy");
  await expect(runPi({ ...run, model: "other/gpt" })).rejects.toThrow(
    "Unexpected Pi model"
  );
  await expect(runPi(run)).rejects.toThrow("Missing Pi extension");
  run.env.SCENARIO = "auth";
  await expect(runPi(run)).rejects.toBeInstanceOf(PiAuthError);
  await writeFile(join(agent, "models.json"), "{}");
  await expect(runPi(run)).rejects.toThrow("identity changed");
  await checkClean();
});
it("tracks parallel members independently and closes unfinished ones on cancellation", async () => {
  const run = await fixture("team");
  run.members.push({ ...reviewer, nativeName: "editor", description: "编辑" });
  const events = piEvents(run);
  const call = { toolName: "subagent", toolCallId: "team" };
  const tasks = [
    { agent: "reviewer", task: "Review" },
    { agent: "editor", task: "Edit" }
  ];
  events.event({ ...call, type: "tool_execution_start", args: { tasks } });
  events.event({
    ...call,
    type: "tool_execution_end",
    isError: true,
    result: {
      details: {
        results: [
          { ...tasks[1], index: 1, exitCode: 0, finalOutput: "ok" },
          { ...tasks[0], index: 0, exitCode: 1, finalOutput: "failed" }
        ]
      }
    }
  });
  expect(run.memberCompleted).toHaveBeenCalledWith("team-1", "ok", "completed");
  expect(run.memberCompleted).toHaveBeenCalledWith("team-0", "failed", "error");
  events.event({
    type: "message_end",
    message: { role: "assistant", stopReason: "stop" }
  });
  expect(events.finish).not.toThrow();
  events.event({
    ...call,
    type: "tool_execution_start",
    args: { agent: "reviewer", task: "retry" }
  });
  events.event({
    ...call,
    type: "tool_execution_end",
    result: {
      details: {
        results: [{ agent: "reviewer", exitCode: 0, finalOutput: " " }]
      }
    }
  });
  expect(run.memberCompleted).toHaveBeenLastCalledWith("team-0", " ", "error");
  events.event({
    ...call,
    type: "tool_execution_start",
    args: { agent: "reviewer", task: "retry" }
  });
  cancel.abort();
  events.dispose();
  expect(run.memberCompleted).toHaveBeenLastCalledWith("team-0", "", "aborted");
});
it("follows members that run in parallel", async () => {
  const run = await fixture("team");
  const events = piEvents(run);
  const call = { toolName: "subagent", toolCallId: "team" };
  const sessionFile = join(ctx.tmp, "second.jsonl");
  const lines = [
    { role: "assistant", content: [{ type: "text", text: "先读第二章" }] },
    {
      role: "assistant",
      content: [
        { type: "toolCall", id: "c1", name: "mcp__deepwrite_member__read" }
      ]
    },
    { role: "toolResult", toolCallId: "c1", isError: false }
  ];
  await appendFile(
    sessionFile,
    lines.map((message) => JSON.stringify({ message }) + "\n").join("")
  );
  const task = { agent: "reviewer", task: "Review" };
  events.event({
    ...call,
    type: "tool_execution_start",
    args: { tasks: [task, task] }
  });
  events.event({
    ...call,
    type: "tool_execution_update",
    partialResult: {
      details: {
        workflowChildren: { children: [{ childId: "task-2", sessionFile }] }
      }
    }
  });
  expect(run.memberMessage).toHaveBeenCalledExactlyOnceWith(
    "team-1",
    "先读第二章"
  );
  expect(run.memberToolStarted).toHaveBeenCalledExactlyOnceWith(
    "team-1",
    "c1",
    "read"
  );
  expect(run.memberToolCompleted).toHaveBeenCalledExactlyOnceWith(
    "team-1",
    "c1",
    false
  );
});
it("shows what a member writes while it runs, without repeating its result", async () => {
  const run = await fixture("team");
  const order: string[] = [];
  run.memberThinking = (_id, delta) => order.push(`thinks ${delta}`);
  run.memberMessage = (_id, delta) => order.push(`says ${delta}`);
  run.memberCompleted = (_id, summary) => order.push(`done ${summary}`);
  const events = piEvents(run);
  const call = { toolName: "subagent", toolCallId: "team" };
  const sessionFile = join(ctx.tmp, "child.jsonl");
  const say = (...content: object[]) =>
    appendFile(
      sessionFile,
      JSON.stringify({ message: { role: "assistant", content } }) + "\n"
    );
  const update = () =>
    events.event({
      ...call,
      type: "tool_execution_update",
      partialResult: {
        details: { progress: [{ agent: "reviewer", index: 0, sessionFile }] }
      }
    });
  events.event({
    ...call,
    type: "tool_execution_start",
    args: { agent: "reviewer", task: "核对时间" }
  });
  update();
  await say(
    { type: "thinking", thinking: "看第三章" },
    { type: "text", text: "先核对时间" }
  );
  update();
  expect(order).toEqual(["thinks 看第三章", "says 先核对时间"]);
  await say({ type: "text", text: "九点半" });
  events.event({
    ...call,
    type: "tool_execution_end",
    result: {
      details: {
        results: [{ agent: "reviewer", exitCode: 0, finalOutput: "九点半" }]
      }
    }
  });
  expect(order.slice(2)).toEqual(["says 九点半", "done 九点半"]);
});
