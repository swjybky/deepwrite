import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mcpText } from "./antigravity-mcp";
import type { LocalSdkContext, LocalSdkRun } from "./local-agent-sdk";
import { LocalTeamDelegationError } from "./local-agent-members";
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
      refresh: "do-not-expose"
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
      scenario === "refresh-error" ? "do-not-expose" : "new-private-refresh"
    );
    expect(
      (await readdir(ctx.tmp)).filter((name) => name.startsWith("dw-"))
    ).toEqual([]);
  }
);
it("separates main/member MCP callers and requires the named role to finish before editing", async () => {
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
it("tracks parallel receipts independently and closes unfinished children on cancellation", async () => {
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
  expect(events.finish).toThrow(LocalTeamDelegationError);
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
  expect(events.blockedWrite("edit")).toBe(true);
  expect(events.finish).toThrow(LocalTeamDelegationError);
  events.event({
    ...call,
    type: "tool_execution_start",
    args: { agent: "reviewer", task: "retry" }
  });
  cancel.abort();
  events.dispose();
  expect(run.memberCompleted).toHaveBeenLastCalledWith("team-0", "", "aborted");
});
