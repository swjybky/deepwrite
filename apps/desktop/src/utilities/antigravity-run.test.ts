import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  utimes,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type {
  AgentRunInput,
  AgentRuntimeEvent,
  PiAgentRuntimeAdapter
} from "@deepwrite/pi-runtime-adapter";
import {
  committedFixtureIndex,
  createLongWorkspaceNavigationSnapshot,
  documentExecutor,
  fixtureIndex,
  profile,
  workspace
} from "../../../../packages/pi-runtime-adapter/src/long-agent-tools.test-support";
import {
  AcpRequestError,
  AcpTimeoutError,
  type AcpConnection
} from "./antigravity-acp";
import { openAntigravityMcp } from "./antigravity-mcp";
import { closeIdleAntigravityHosts } from "./antigravity-host";
import { formatAntigravityHookCommand } from "./antigravity-read-file";
import { runAntigravity } from "./antigravity-run";

const {
  acpInitialize,
  acpLaunch,
  acpNetworkFailure,
  acpRequests,
  answerPrompt,
  notify
} = vi.hoisted(() => ({
  acpInitialize: vi.fn<() => Promise<{ protocolVersion: number }>>(),
  acpLaunch: vi.fn(),
  acpNetworkFailure: { current: false },
  acpRequests: vi.fn<(method: string, params: object) => unknown>(),
  answerPrompt:
    vi.fn<
      (
        connection: Pick<AcpConnection, "onPermission">,
        params: object
      ) => Promise<{ stopReason: string }>
    >(),
  notify: vi.fn()
}));

vi.mock("./antigravity-acp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./antigravity-acp")>()),
  AcpConnection: class {
    constructor(...args: ConstructorParameters<typeof AcpConnection>) {
      acpLaunch(...args);
    }
    get networkFailure() {
      return acpNetworkFailure.current;
    }
    onPermission?: NonNullable<AcpConnection["onPermission"]>;
    notify = notify;
    async initialize() {
      return acpInitialize();
    }
    async request(method: string, params: object) {
      const override = acpRequests(method, params);
      if (override !== undefined) return override;
      if (method === "session/prompt") return answerPrompt(this, params);
      if (method === "session/set_config_option") {
        return {
          configOptions: [
            { id: "model", type: "select", currentValue: "synthetic-model" }
          ]
        };
      }
      if (method === "session/new") return { sessionId: "native-long" };
      return {};
    }
    close() {}
  }
}));

vi.mock("./antigravity-mcp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./antigravity-mcp")>()),
  openAntigravityMcp: vi.fn(async () => ({
    endpoint: "synthetic-endpoint",
    token: "synthetic-token",
    tokenFile: "synthetic-token-file",
    close: async () => {}
  }))
}));

let root: string;
beforeEach(async () => {
  vi.clearAllMocks();
  acpNetworkFailure.current = false;
  acpInitialize.mockResolvedValue({ protocolVersion: 1 });
  acpRequests.mockReset();
  answerPrompt.mockResolvedValue({ stopReason: "end_turn" });
  root = await mkdtemp(join(await realpath(tmpdir()), "dw-ag-long-run-"));
});
afterEach(async () => {
  await closeIdleAntigravityHosts();
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

function fixture() {
  const longWorkspace = {
    ...workspace("long", "draft", "chapter_one"),
    agentsMd: "Synthetic work instructions"
  };
  const index = fixtureIndex();
  const body = index.chapters[0]!.body;
  const original = "The lantern was dark.";
  const longCommandExecutor = documentExecutor(index, { [body.id]: original });
  const input: AgentRunInput = {
    runId: "long_ag_run",
    sessionId: "long_ag_session",
    prompt: "Change the lantern.",
    promptLocale: "en-US",
    workspaceContext: { longWorkspace },
    longAgentProfile: profile("long"),
    longCommandExecutor
  };
  const launch = {
    provider: "antigravity" as const,
    workId: longWorkspace.bookId,
    cwd: root,
    tmp: root,
    home: root,
    sessionsFile: join(root, "sessions.json"),
    bridgeCommand: "synthetic-command",
    bridgeEntry: "synthetic-bridge",
    executable: "synthetic-executable"
  };
  const selection = {
    provider: "antigravity",
    model: "synthetic-model"
  } as const;
  const broker = {
    waitForUserInput: vi.fn<PiAgentRuntimeAdapter["waitForUserInput"]>(() => {
      throw new Error("Approval may not block ACP");
    })
  };
  async function run(overrides: Partial<AgentRunInput> = {}) {
    const events: AgentRuntimeEvent[] = [];
    for await (const event of runAntigravity(
      { ...input, ...overrides },
      selection,
      launch,
      { ...selection, mode: "provider" },
      broker
    ))
      events.push(event);
    return events;
  }
  return {
    input,
    launch,
    selection,
    body,
    original,
    longCommandExecutor,
    broker,
    run
  };
}

const permit = (
  connection: Pick<AcpConnection, "onPermission">,
  name: string,
  kind: string,
  toolCallId: string,
  rawInput: object
) =>
  connection.onPermission!({
    sessionId: "native-long",
    toolCall: { name, kind, toolCallId, rawInput },
    options: [
      { kind: "allow_once", optionId: "allow" },
      { kind: "reject_once", optionId: "reject" }
    ]
  });

it("cancels Antigravity when mandatory ledger review outlives its tool deadline", async () => {
  const f = fixture();
  const index = committedFixtureIndex();
  f.input.workspaceContext!.longWorkspace!.navigation =
    createLongWorkspaceNavigationSnapshot(index);
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
    timeout(ms === 150_000 ? 30 : ms)
  );
  f.broker.waitForUserInput.mockImplementationOnce(
    (_request, signal) =>
      new Promise((_resolve, reject) => {
        signal!.addEventListener("abort", () => reject(new Error("aborted")), {
          once: true
        });
      })
  );
  let response: unknown;
  answerPrompt.mockImplementationOnce(async (connection) => {
    const [{ call }] = vi.mocked(openAntigravityMcp).mock.calls[0]!;
    const args = { id: "commit_one" };
    await permit(connection, "mcp_deepwrite_delete", "other", "delete-1", args);
    response = await call("delete", args, {});
    return { stopReason: "end_turn" };
  });

  const events = await f.run({
    longCommandExecutor: documentExecutor(index),
    writeApprovalMode: "auto-approve"
  });
  expect(
    events.some((event) => event.type === "long.ledger_commit_delete_proposal")
  ).toBe(true);
  expect(
    events.some((event) => event.type === "agent.user_input_requested")
  ).toBe(true);
  expect(notify).toHaveBeenCalledWith("session/cancel", {
    sessionId: "native-long"
  });
  expect(response).toMatchObject({ isError: true });
  expect(events.at(-1)).toMatchObject({
    type: "agent.error",
    payload: { code: "antigravity.approval" }
  });
});

it.each(["request-approval", "auto-approve"] as const)(
  "routes authorized chapter deletion through the selected approval mode (%s)",
  async (writeApprovalMode) => {
    const f = fixture();
    const toolCallId = "delete-chapter";
    const args = { id: "chapter_one" };
    f.broker.waitForUserInput.mockImplementationOnce(
      async ({ sessionId, runId, requestId }) => ({
        sessionId,
        runId,
        requestId,
        answers: [],
        writeApproval: {
          items: [
            {
              title: "Chapter one",
              status: "rejected",
              toolCallIds: [toolCallId]
            }
          ]
        }
      })
    );
    let response: unknown;
    answerPrompt.mockImplementationOnce(async (connection) => {
      const [{ call, tools }] = vi.mocked(openAntigravityMcp).mock.calls[0]!;
      expect(tools.some(({ name }) => name === "delete")).toBe(true);
      await permit(
        connection,
        "mcp_deepwrite_delete",
        "other",
        toolCallId,
        args
      );
      response = await call("delete", args, {});
      return { stopReason: "end_turn" };
    });
    const events = await f.run({ writeApprovalMode });
    expect(
      events.filter(({ type }) => type === "long.mutation_proposal")
    ).toMatchObject([
      {
        payload: { toolCallId, review: { action: "delete", targetId: args.id } }
      }
    ]);
    const requests = events.filter(
      ({ type }) => type === "agent.user_input_requested"
    );
    if (writeApprovalMode === "request-approval") {
      expect(requests).toMatchObject([
        {
          payload: {
            source: "write_approval",
            writeApproval: { toolCallIds: [toolCallId] }
          }
        }
      ]);
      expect(response).toMatchObject({
        content: [{ text: expect.stringContaining("rejected") }]
      });
    } else {
      expect(requests).toHaveLength(0);
      expect(f.broker.waitForUserInput).not.toHaveBeenCalled();
    }
  }
);

it.each(["request-approval", "auto-approve"] as const)(
  "streams a chapter proposal without waiting for approval (%s)",
  async (writeApprovalMode) => {
    const f = fixture();
    const controller = new AbortController();
    const results: unknown[] = [];
    answerPrompt.mockImplementationOnce(async (connection) => {
      const [{ call, tools }] = vi.mocked(openAntigravityMcp).mock.calls[0]!;
      expect(tools.some(({ name }) => name === "edit")).toBe(true);
      expect(
        await permit(connection, "write_file", "edit", "native-edit", {
          path: "chapters/a.md"
        })
      ).toEqual({ outcome: { outcome: "selected", optionId: "reject" } });
      const invoke = async (name: string, id: string, args: object) => {
        expect(
          await permit(connection, `mcp_deepwrite_${name}`, "other", id, args)
        ).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
        results.push(await call(name, args, {}));
      };
      const target = { id: "chapter_one", document: "body" };
      await invoke("read", "first-read", target);
      await invoke("edit", "propose-edit", {
        ...target,
        replacements: [{ original_text: "was dark", new_text: "was lit" }],
        summary: "Light the lantern"
      });
      await invoke("read", "read-overlay", target);
      if (writeApprovalMode === "request-approval") controller.abort();
      return { stopReason: "end_turn" };
    });
    const events = await f.run({
      writeApprovalMode,
      signal: controller.signal,
      proposalSettlements: {
        items: [{ title: "Review the outline", status: "rejected" }]
      }
    });
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "long.chapter_write_proposal",
        payload: expect.objectContaining({
          bookId: f.launch.workId,
          toolCallId: "propose-edit",
          file: expect.objectContaining({
            beforeText: f.original,
            afterText: "The lantern was lit."
          })
        })
      })
    );
    expect(f.broker.waitForUserInput).not.toHaveBeenCalled();
    expect(
      events.some(({ type }) => type === "agent.user_input_requested")
    ).toBe(false);
    expect(results).toHaveLength(3);
    expect(results[1]).not.toHaveProperty("isError");
    expect(results[2]).toMatchObject({
      content: [{ text: expect.stringContaining("The lantern was lit.") }]
    });
    expect(
      new Set(f.longCommandExecutor.mock.calls.map(([command]) => command.type))
    ).toEqual(new Set(["long.getWorkspaceIndex", "long.readDocument"]));
    expect(events.at(-1)?.type).toBe(
      writeApprovalMode === "request-approval"
        ? "agent.error"
        : "agent.completed"
    );
    const { prompt } = answerPrompt.mock.calls[0]![1] as {
      prompt: { text: string }[];
    };
    expect(prompt[0]?.text).toContain("Review the outline");
    const context = prompt[1]?.text;
    expect(context).toContain(
      "Work instructions (AGENTS.md):\nSynthetic work instructions"
    );
    expect(context).toContain('read(id="chapter_one", document="card")');
    expect(context).toContain("scope_id=volume_one");
    expect(context).toContain("category_id=world_rules");
    expect(context).toContain("type_id=protagonist");
    if (writeApprovalMode === "request-approval") {
      expect(notify).toHaveBeenCalledWith("session/cancel", {
        sessionId: "native-long"
      });
      expect(events.at(-1)?.payload).toMatchObject({
        code: "pi_agent.aborted"
      });
    }
  }
);

it("reuses a static tool configuration and gives each writing process its own connection", async () => {
  const { launch, run } = fixture();
  const tools = join(launch.home, "writing-tools");
  const file = join(tools, ".agents", "mcp_config.json");
  const hooksFile = join(tools, ".agents", "hooks.json");
  const endpoints = ["first", "second", "third"];
  for (const id of endpoints) {
    vi.mocked(openAntigravityMcp).mockResolvedValueOnce({
      endpoint: id,
      token: "synthetic",
      tokenFile: id + ".token",
      close: async () => {}
    });
  }
  const traces = await Promise.all([
    run({ sessionId: "a" }),
    run({ sessionId: "b" })
  ]);
  expect(traces.map((events) => events.at(-1)?.type)).toEqual([
    "agent.completed",
    "agent.completed"
  ]);
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
    mcpServers: {
      deepwrite_work: {
        command: launch.bridgeCommand,
        args: [launch.bridgeEntry],
        env: { ELECTRON_RUN_AS_NODE: "1" }
      }
    }
  });
  expect(JSON.parse(await readFile(hooksFile, "utf8"))).toEqual({
    "deepwrite-clean-read-file": {
      PostToolUse: [
        {
          matcher: "read_file",
          hooks: [
            {
              type: "command",
              command: formatAntigravityHookCommand(
                launch.bridgeCommand,
                launch.bridgeEntry,
                "--read-file-hook"
              ),
              timeout: 5
            }
          ]
        }
      ]
    },
    "deepwrite-team": {
      PreToolUse: [
        {
          matcher: expect.stringContaining("define_subagent"),
          hooks: [
            {
              type: "command",
              command: expect.stringContaining("--team-hook"),
              timeout: 5
            }
          ]
        }
      ]
    }
  });
  await closeIdleAntigravityHosts();
  await utimes(file, 1, 1);
  await utimes(hooksFile, 1, 1);
  await run({ sessionId: "b" });
  expect((await stat(file)).mtimeMs).toBe(1000);
  expect((await stat(hooksFile)).mtimeMs).toBe(1000);
  for (const id of endpoints)
    expect(acpLaunch).toHaveBeenCalledWith(launch, {
      toolDirectory: tools,
      env: {
        DEEPWRITE_AG_MCP_SOCKET: id,
        DEEPWRITE_AG_MCP_TOKEN_FILE: id + ".token"
      }
    });
  expect(acpRequests).toHaveBeenCalledWith("session/new", {
    cwd: launch.cwd,
    mcpServers: [
      {
        name: "deepwrite",
        command: launch.bridgeCommand,
        args: [launch.bridgeEntry],
        env: [{ name: "ELECTRON_RUN_AS_NODE", value: "1" }]
      }
    ]
  });
  expect(existsSync(join(launch.cwd, ".agents", "plugins", "deepwrite"))).toBe(
    false
  );
});

it.each([true, false])(
  "preserves the original turn result when cleanup fails (prompt success %s)",
  async (success) => {
    const { run } = fixture();
    if (!success)
      answerPrompt.mockRejectedValueOnce(new Error("Synthetic prompt failure"));
    const busy = Object.assign(new Error("synthetic busy"), { code: "EBUSY" });
    vi.mocked(openAntigravityMcp).mockResolvedValueOnce({
      endpoint: "synthetic",
      token: "synthetic",
      tokenFile: "synthetic.token",
      close: async () => {
        throw busy;
      }
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const terminal = (await run()).at(-1);
      await closeIdleAntigravityHosts();
      expect(terminal).toMatchObject(
        success
          ? { type: "agent.completed" }
          : { type: "agent.error", payload: { code: "antigravity.run_failed" } }
      );
      expect(warn).toHaveBeenCalledWith("Antigravity MCP cleanup failed", busy);
    } finally {
      warn.mockRestore();
    }
  }
);

it("resumes an ACP session only for the matching work and DeepWrite session", async () => {
  const { input, launch, run } = fixture();
  await writeFile(
    launch.sessionsFile,
    JSON.stringify({
      [input.sessionId]: {
        workId: "book-unrelated",
        acpSessionId: "not-this-work"
      }
    })
  );
  expect((await run()).at(-1)?.type).toBe("agent.completed");
  expect(
    acpRequests.mock.calls.some(([method]) => method === "session/resume")
  ).toBe(false);
  expect(acpRequests).toHaveBeenCalledWith("session/new", expect.anything());

  await closeIdleAntigravityHosts();
  acpRequests.mockClear();
  expect((await run()).at(-1)?.type).toBe("agent.completed");
  expect(acpRequests).toHaveBeenCalledWith(
    "session/resume",
    expect.objectContaining({ sessionId: "native-long" })
  );

  acpRequests.mockClear();
  expect(
    (await run({ sessionId: "another_deepwrite_session" })).at(-1)?.type
  ).toBe("agent.completed");
  expect(
    acpRequests.mock.calls.some(([method]) => method === "session/resume")
  ).toBe(false);
});

const requested = (method: string) =>
  acpRequests.mock.calls.filter(([name]) => name === method).length;

it("asks a follow-up in the process that answered the last question", async () => {
  const { run } = fixture();
  await run();
  await run();
  expect(acpLaunch).toHaveBeenCalledOnce();
  expect(acpInitialize).toHaveBeenCalledOnce();
  expect(requested("session/new")).toBe(1);
  expect(requested("session/resume")).toBe(0);
  expect(answerPrompt).toHaveBeenCalledTimes(2);

  // A rewritten history needs a new native session, not a new process.
  await run({ conversationHistoryMode: "replace" });
  await run({ sessionId: "another_deepwrite_session" });
  expect(requested("session/new")).toBe(3);
  expect(acpLaunch).toHaveBeenCalledOnce();
});

it("runs a follow-up's tools against that follow-up", async () => {
  const { run } = fixture();
  await run();
  const [{ call }] = vi.mocked(openAntigravityMcp).mock.calls[0]!;
  const args = { id: "chapter_one", document: "body" };
  await expect(call("read", args, {})).resolves.toMatchObject({
    isError: true
  });
  let response: unknown;
  answerPrompt.mockImplementationOnce(async (connection) => {
    await permit(connection, "mcp_deepwrite_read", "other", "read-2", args);
    response = await call("read", args, {});
    return { stopReason: "end_turn" };
  });
  await run();
  expect(response).toMatchObject({ content: [{ type: "text" }] });
  expect(response).not.toHaveProperty("isError");
});

it("moves to a new process when an idle one stopped working", async () => {
  const { run } = fixture();
  await run();
  acpRequests.mockImplementationOnce(() => {
    throw new AcpTimeoutError("session/set_mode");
  });
  expect((await run()).at(-1)?.type).toBe("agent.completed");
  expect(acpLaunch).toHaveBeenCalledTimes(2);
  expect(answerPrompt).toHaveBeenCalledTimes(2);
});

it.each(["cancelled", "failed", "offline"])(
  "starts over after a turn that was %s",
  async (end) => {
    const { run } = fixture();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const controller = new AbortController();
    answerPrompt.mockImplementationOnce(async () => {
      if (end === "cancelled") controller.abort();
      if (end === "failed") throw new Error("Synthetic prompt failure");
      if (end === "offline") acpNetworkFailure.current = true;
      return { stopReason: end === "cancelled" ? "cancelled" : "end_turn" };
    });
    await run({ signal: controller.signal });
    acpNetworkFailure.current = false;
    await run();
    expect(acpLaunch).toHaveBeenCalledTimes(2);
  }
);

it("cancels the native turn when DeepWrite stops reading its events", async () => {
  const f = fixture();
  let release!: () => void;
  answerPrompt.mockImplementationOnce(
    (connection) =>
      new Promise((resolve) => {
        release = () => resolve({ stopReason: "cancelled" });
        (connection as Pick<AcpConnection, "onUpdate">).onUpdate!({
          sessionId: "native-long",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "Story" }
          }
        });
      })
  );
  notify.mockImplementationOnce(() => release());
  for await (const event of runAntigravity(
    f.input,
    f.selection,
    f.launch,
    { ...f.selection, mode: "provider" },
    f.broker
  ))
    if (event.type === "agent.delta") break;
  expect(notify).toHaveBeenCalledWith("session/cancel", {
    sessionId: "native-long"
  });
});

it("streams Antigravity subagent lifecycle, tools, and completion from ACP and brain state", async () => {
  const f = fixture();
  const brain = join(f.launch.home, "antigravity-acp", "brain");
  const parentId = "native-long";
  const childId = "child-sub-1";
  answerPrompt.mockImplementationOnce(async (connection) => {
    const onUpdate = (connection as Pick<AcpConnection, "onUpdate">).onUpdate!;
    onUpdate({
      sessionId: parentId,
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call_sub_1",
        name: "invoke_subagent",
        args: {
          TypeName: "entry-1234567890ab",
          Role: "Critic",
          Prompt: "检查灯塔段落"
        },
        status: "in_progress"
      }
    });
    await mkdir(join(brain, parentId, ".system_generated", "subagents"), {
      recursive: true
    });
    await mkdir(join(brain, parentId, ".system_generated", "messages"), {
      recursive: true
    });
    await mkdir(join(brain, childId, ".system_generated", "messages"), {
      recursive: true
    });
    await mkdir(join(brain, childId, ".system_generated", "logs"), {
      recursive: true
    });
    await writeFile(
      join(
        brain,
        parentId,
        ".system_generated",
        "subagents",
        `${childId}.json`
      ),
      JSON.stringify({
        conversationId: childId,
        subagentDescriptor: { typeName: "entry-1234567890ab", role: "Critic" },
        state: "SUBAGENT_STATE_ALIVE"
      })
    );
    await writeFile(
      join(brain, childId, ".system_generated", "messages", "m1.json"),
      JSON.stringify({
        id: "m1",
        sender: parentId,
        recipient: childId,
        timestamp: "2026-12-04T01:00:01Z",
        content: "检查灯塔段落",
        sourceMetadata: {
          tool: { toolCall: { id: "call_sub_1", name: "invoke_subagent" } }
        }
      })
    );
    onUpdate({
      sessionId: parentId,
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "call_sub_1",
        name: "invoke_subagent",
        status: "completed"
      }
    });
    await writeFile(
      join(brain, childId, ".system_generated", "logs", "transcript.jsonl"),
      `${[
        {
          step_index: 1,
          type: "PLANNER_RESPONSE",
          status: "DONE",
          input_tokens: 400,
          output_tokens: 60,
          thinking: "正在阅读灯塔段落",
          tool_calls: [
            { name: "read_file", args: { Path: '"materials/note.md"' } }
          ]
        },
        {
          step_index: 2,
          type: "GENERIC",
          status: "DONE",
          content: "1: Beacon Seven"
        }
      ]
        .map((line) => JSON.stringify(line))
        .join("\n")}\n`
    );
    await writeFile(
      join(brain, parentId, ".system_generated", "messages", "reply.json"),
      JSON.stringify({
        id: "reply",
        sender: childId,
        recipient: parentId,
        timestamp: "2026-12-04T01:00:05Z",
        content: "灯塔段落检查完毕，无逻辑漏洞。"
      })
    );
    return { stopReason: "end_turn" };
  });

  const events: AgentRuntimeEvent[] = [];
  for await (const event of runAntigravity(
    f.input,
    f.selection,
    {
      ...f.launch,
      subagents: [
        {
          id: "member-critic",
          name: "剧情审稿员",
          nativeName: "entry-1234567890ab"
        }
      ]
    },
    { ...f.selection, mode: "provider" },
    f.broker
  )) {
    events.push(event);
  }

  expect(events.find((e) => e.type === "subagent.started")).toMatchObject({
    payload: {
      parentToolCallId: "call_sub_1",
      subagentId: "member-critic",
      name: "剧情审稿员",
      task: "检查灯塔段落"
    }
  });
  expect(
    events.some(
      (e) =>
        e.type === "subagent.activity" &&
        e.payload.activity.type === "tool_completed" &&
        e.payload.activity.toolName === "read_file"
    )
  ).toBe(true);
  expect(events.find((e) => e.type === "subagent.completed")).toMatchObject({
    payload: {
      parentToolCallId: "call_sub_1",
      status: "completed",
      summary: "灯塔段落检查完毕，无逻辑漏洞。",
      usage: { inputTokens: 400, outputTokens: 60, totalTokens: 460 }
    }
  });
  expect(events.at(-1)?.type).toBe("agent.completed");
});

it("classifies initialize and session/new AcpTimeoutError as network timeout, logs diagnostics, and delays turn_started until connected", async () => {
  const { run } = fixture();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    acpInitialize.mockRejectedValueOnce(new AcpTimeoutError("initialize"));
    const initEvents = await run({ promptLocale: "zh-CN" });
    expect(initEvents.some((e) => e.type === "agent.turn_started")).toBe(false);
    expect(initEvents.at(-1)).toMatchObject({
      type: "agent.error",
      payload: {
        code: "antigravity.network",
        message:
          "连接 Antigravity 超时，请检查网络或设置中的 Antigravity 系统代理。"
      }
    });
    expect(warn).toHaveBeenCalledWith(
      "Antigravity turn failed",
      expect.objectContaining({
        stage: "initialize",
        errorName: "AcpTimeoutError",
        method: "initialize"
      })
    );

    warn.mockClear();
    acpRequests.mockImplementation((method) => {
      if (method === "session/new") {
        return Promise.reject(new AcpTimeoutError("session/new"));
      }
      return undefined;
    });
    const sessionEvents = await run({ promptLocale: "en-US" });
    expect(sessionEvents.some((e) => e.type === "agent.turn_started")).toBe(
      false
    );
    expect(sessionEvents.at(-1)).toMatchObject({
      type: "agent.error",
      payload: {
        code: "antigravity.network",
        message:
          "Connecting to Antigravity timed out. Check your network or the Antigravity System proxy setting."
      }
    });
    expect(warn).toHaveBeenCalledWith(
      "Antigravity turn failed",
      expect.objectContaining({
        stage: "session_new",
        errorName: "AcpTimeoutError",
        method: "session/new"
      })
    );

    warn.mockClear();
    acpRequests.mockReset();
    answerPrompt.mockRejectedValueOnce(new AcpTimeoutError("session/prompt"));
    const promptTimeoutEvents = await run({ promptLocale: "zh-CN" });
    expect(
      promptTimeoutEvents.some((e) => e.type === "agent.turn_started")
    ).toBe(true);
    expect(promptTimeoutEvents.at(-1)).toMatchObject({
      type: "agent.error",
      payload: {
        code: "antigravity.network",
        message:
          "Antigravity 响应超时，请检查网络或 Antigravity 系统代理后重试。"
      }
    });
    expect(warn).toHaveBeenCalledWith(
      "Antigravity turn failed",
      expect.objectContaining({
        stage: "session_prompt",
        errorName: "AcpTimeoutError",
        method: "session/prompt"
      })
    );
  } finally {
    warn.mockRestore();
  }
});

it("prioritizes network failures over model_missing during model configuration and preserves genuine model_missing", async () => {
  const { run } = fixture();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    // 1. Generic acp_error on set_config_option while stderr flagged networkFailure -> antigravity.network
    acpNetworkFailure.current = true;
    acpRequests.mockImplementation((method) => {
      if (method === "session/set_config_option") {
        return Promise.reject(
          new AcpRequestError({ code: -32603, message: "Internal error" })
        );
      }
      return undefined;
    });
    expect((await run({ promptLocale: "zh-CN" })).at(-1)).toMatchObject({
      type: "agent.error",
      payload: { code: "antigravity.network" }
    });

    // 2. set_config_option leaves currentValue on default model while networkFailure is true -> antigravity.network
    acpRequests.mockImplementation((method) => {
      if (method === "session/set_config_option") {
        return Promise.resolve({
          configOptions: [
            { id: "model", type: "select", currentValue: "default-only" }
          ]
        });
      }
      return undefined;
    });
    expect((await run({ promptLocale: "zh-CN" })).at(-1)).toMatchObject({
      type: "agent.error",
      payload: { code: "antigravity.network" }
    });

    // 3. Network error in JSON-RPC data without stderr flag -> antigravity.network
    acpNetworkFailure.current = false;
    acpRequests.mockImplementation((method) => {
      if (method === "session/set_config_option") {
        return Promise.reject(
          new AcpRequestError({
            code: -32603,
            message: "Internal error",
            data: { details: "context deadline exceeded" }
          })
        );
      }
      return undefined;
    });
    expect((await run({ promptLocale: "zh-CN" })).at(-1)).toMatchObject({
      type: "agent.error",
      payload: { code: "antigravity.network" }
    });

    // 4. Genuine unsupported model without network failure -> antigravity.model_missing
    acpRequests.mockImplementation((method) => {
      if (method === "session/set_config_option") {
        return Promise.reject(
          new AcpRequestError({ code: -32602, message: "unsupported model" })
        );
      }
      return undefined;
    });
    expect((await run({ promptLocale: "zh-CN" })).at(-1)).toMatchObject({
      type: "agent.error",
      payload: { code: "antigravity.model_missing" }
    });
  } finally {
    warn.mockRestore();
  }
});

it("exposes DW preset management tools over Antigravity MCP and completes review + apply without blocking", async () => {
  const f = fixture();
  const { applyDwPresetPatchOperations, createBlankDwPreset } =
    await import("@deepwrite/contracts");
  const current = createBlankDwPreset({
    id: "preset_work_desc",
    name: "作品说明预设",
    description: "旧说明",
    personaName: "掌世者"
  });
  current.persona.prompt = "保持冷静克制。\n禁止剧透。";
  const scope = { bookType: "long" as const, bookId: f.launch.workId };
  const presetExecutor = vi.fn(async (command) => {
    if (command.type === "dwPreset.agentList") {
      return {
        status: "accepted" as const,
        requestId: command.id,
        payload: {
          presets: [
            {
              id: current.id,
              name: current.name,
              description: current.description,
              version: current.version,
              personaName: current.persona.name,
              groupCount: current.groups.length,
              variantCount: 0,
              modeCount: current.modes.length,
              updatedAt: "2026-12-25T00:00:00.000Z"
            }
          ],
          invalid: []
        }
      };
    }
    if (command.type === "dwPreset.agentRead") {
      return {
        status: "accepted" as const,
        requestId: command.id,
        payload: current
      };
    }
    if (command.type === "dwPreset.agentPreviewChange") {
      const after = applyDwPresetPatchOperations(
        current,
        command.payload.operations
      );
      return {
        status: "accepted" as const,
        requestId: command.id,
        payload: {
          scope,
          presetId: current.id,
          baseVersion: current.version,
          summary: command.payload.summary,
          before: current,
          after
        }
      };
    }
    return {
      status: "accepted" as const,
      requestId: command.id,
      payload: {
        presetId: current.id,
        name: command.payload.after.name,
        version: current.version + 1
      }
    };
  });

  f.broker.waitForUserInput.mockImplementationOnce(
    async ({ sessionId, runId, requestId }) => ({
      sessionId,
      runId,
      requestId,
      answers: [{ id: "preset-change", selectedOptionIds: ["accept"] }]
    })
  );

  let proposeResponse: unknown;
  answerPrompt.mockImplementationOnce(async (connection) => {
    const [{ call, tools }] = vi.mocked(openAntigravityMcp).mock.calls[0]!;
    expect(tools.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "list_dw_presets",
        "read_dw_preset",
        "propose_dw_preset_change"
      ])
    );

    const invoke = async (name: string, id: string, args: object) => {
      expect(
        await permit(connection, `mcp_deepwrite_${name}`, "other", id, args)
      ).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
      return call(name, args, {});
    };

    const listRes = await invoke("list_dw_presets", "call_list", {});
    expect(JSON.stringify(listRes)).toContain("作品说明预设");
    await invoke("read_dw_preset", "call_read", { preset_id: current.id });
    proposeResponse = await invoke("propose_dw_preset_change", "call_propose", {
      preset_id: current.id,
      summary: "补充作品说明与禁忌规则",
      operations: [
        { action: "update-info", description: "更新后的作品说明" },
        {
          action: "update-persona",
          prompt_replacements: [
            { original_text: "禁止剧透。", new_text: "严禁提前剧透关键反转。" }
          ]
        }
      ]
    });
    return { stopReason: "end_turn" };
  });

  const events = await f.run({
    promptLocale: "zh-CN",
    presetManagement: {
      scope,
      description: "查看或局部修改 DW 预设"
    },
    presetManagementCommandExecutor: presetExecutor
  });

  expect(proposeResponse).toMatchObject({
    content: [{ text: expect.stringContaining("v2") }]
  });
  expect(proposeResponse).not.toHaveProperty("isError", true);
  expect(
    events.filter(({ type }) => type === "agent.user_input_requested")
  ).toMatchObject([
    {
      payload: {
        source: "dw_preset_change",
        presetReview: expect.objectContaining({
          presetId: current.id,
          summary: "补充作品说明与禁忌规则"
        })
      }
    }
  ]);
  expect(presetExecutor.mock.calls.map(([cmd]) => cmd.type)).toEqual([
    "dwPreset.agentList",
    "dwPreset.agentRead",
    "dwPreset.agentPreviewChange",
    "dwPreset.agentApplyChange"
  ]);
  expect(events.at(-1)?.type).toBe("agent.completed");
});

it("lets Antigravity main agent read and edit work instructions (agents_md) via MCP", async () => {
  const f = fixture();
  const baseExecutor = f.longCommandExecutor;
  const longCommandExecutor = vi.fn(async (command, signal) => {
    if (command.type === "long.readAgentsMd") {
      return {
        status: "accepted" as const,
        requestId: command.id,
        payload: {
          bookId: f.launch.workId,
          content: "Synthetic work instructions",
          truncated: false
        }
      };
    }
    return baseExecutor(command, signal);
  });
  let editResponse: unknown;
  answerPrompt.mockImplementationOnce(async (connection) => {
    const [{ call }] = vi.mocked(openAntigravityMcp).mock.calls[0]!;
    // Native file edit on host AGENTS.md is denied with actionable guidance toward agents_md MCP.
    expect(
      await permit(connection, "edit_file", "edit", "native_agents_md", {
        Path: "AGENTS.md"
      })
    ).toEqual({ outcome: { outcome: "selected", optionId: "reject" } });
    // Main agent MCP call through call_mcp_tool or mcp_deepwrite_edit succeeds for agents_md.
    expect(
      await permit(connection, "mcp_deepwrite_read", "other", "read_ctx", {
        id: "agents_md"
      })
    ).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
    await call("read", { id: "agents_md" }, {});

    const editArgs = {
      id: "agents-md",
      replacements: [
        {
          original_text: "Synthetic work instructions",
          new_text: "Synthetic work instructions\nKeep pacing tight."
        }
      ],
      summary: "Update work instructions"
    };
    expect(
      await permit(connection, "call_mcp_tool", "other", "edit_ctx", {
        ServerName: "deepwrite_work",
        ToolName: "edit",
        Arguments: JSON.stringify(editArgs)
      })
    ).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
    editResponse = await call("edit", editArgs, {});
    return { stopReason: "end_turn" };
  });

  const events = await f.run({ promptLocale: "zh-CN", longCommandExecutor });
  expect(editResponse).not.toHaveProperty("isError", true);
  expect(
    events.filter(({ type }) => type === "long.mutation_proposal")
  ).toMatchObject([
    {
      payload: {
        review: {
          targetKind: "agents_md",
          targetId: "agents_md"
        }
      }
    }
  ]);
  expect(events.at(-1)?.type).toBe("agent.completed");
});

it("reports an honest unsaved error when a DW preset review times out in Antigravity MCP", async () => {
  const deadline = new AbortController();
  const timeoutSpy = vi
    .spyOn(AbortSignal, "timeout")
    .mockImplementation(() => deadline.signal);
  try {
    const f = fixture();
    const { applyDwPresetPatchOperations, createBlankDwPreset } =
      await import("@deepwrite/contracts");
    const current = createBlankDwPreset({
      id: "preset_timeout",
      name: "作品说明预设",
      description: "旧说明",
      personaName: "掌世者"
    });
    const scope = { bookType: "long" as const, bookId: f.launch.workId };
    const presetExecutor = vi.fn(async (command) => {
      if (command.type === "dwPreset.agentRead") {
        return {
          status: "accepted" as const,
          requestId: command.id,
          payload: current
        };
      }
      if (command.type === "dwPreset.agentPreviewChange") {
        return {
          status: "accepted" as const,
          requestId: command.id,
          payload: {
            scope,
            presetId: current.id,
            baseVersion: current.version,
            summary: command.payload.summary,
            before: current,
            after: applyDwPresetPatchOperations(
              current,
              command.payload.operations
            )
          }
        };
      }
      throw new Error(`Unexpected command: ${command.type}`);
    });
    let reviewWaiting!: () => void;
    const reviewRequested = new Promise<void>((resolve) => {
      reviewWaiting = resolve;
    });
    f.broker.waitForUserInput.mockImplementationOnce((_request, signal) => {
      reviewWaiting();
      return new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), {
          once: true
        });
      });
    });

    let timedOutResponse: unknown;
    answerPrompt.mockImplementationOnce(async (connection) => {
      const [{ call }] = vi.mocked(openAntigravityMcp).mock.calls[0]!;
      expect(
        await permit(
          connection,
          "mcp_deepwrite_read_dw_preset",
          "other",
          "r1",
          {
            preset_id: current.id
          }
        )
      ).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
      await call("read_dw_preset", { preset_id: current.id }, {});

      const args = {
        preset_id: current.id,
        summary: "修改说明",
        operations: [{ action: "update-info", description: "新说明" }]
      };
      expect(
        await permit(
          connection,
          "mcp_deepwrite_propose_dw_preset_change",
          "other",
          "p1",
          args
        )
      ).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
      const pending = call("propose_dw_preset_change", args, {});
      await reviewRequested;
      deadline.abort(new DOMException("Timed out", "TimeoutError"));
      timedOutResponse = await pending;
      return { stopReason: "end_turn" };
    });

    await f.run({
      promptLocale: "zh-CN",
      presetManagement: { scope, description: "查看或局部修改 DW 预设" },
      presetManagementCommandExecutor: presetExecutor
    });

    expect(timedOutResponse).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining("未保存") }]
    });
    expect(
      presetExecutor.mock.calls.some(
        ([cmd]) => cmd.type === "dwPreset.agentApplyChange"
      )
    ).toBe(false);
  } finally {
    timeoutSpy.mockRestore();
  }
});
