import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type {
  AgentRunInput,
  AgentRuntimeEvent
} from "@deepwrite/pi-runtime-adapter";
import {
  documentExecutor,
  fixtureIndex,
  profile,
  workspace
} from "../../../../packages/pi-runtime-adapter/src/long-agent-tools.test-support";
import type { AcpConnection } from "./antigravity-acp";
import { openAntigravityMcp } from "./antigravity-mcp";
import { runAntigravity } from "./antigravity-run";

const { acpRequests, answerPrompt, notify } = vi.hoisted(() => ({
  acpRequests: vi.fn<(method: string, params: object) => void>(),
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
    onPermission?: NonNullable<AcpConnection["onPermission"]>;
    notify = notify;
    async initialize() {
      return { protocolVersion: 1 };
    }
    async request(method: string, params: object) {
      acpRequests(method, params);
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
    close: async () => {}
  }))
}));

let root: string;
beforeEach(async () => {
  vi.clearAllMocks();
  answerPrompt.mockResolvedValue({ stopReason: "end_turn" });
  root = await mkdtemp(join(tmpdir(), "dw-ag-long-run-"));
});
afterEach(async () => {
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
    waitForUserInput: vi.fn(() => {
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
  return { input, launch, body, original, longCommandExecutor, broker, run };
}

it.each(["request-approval", "auto-approve"] as const)(
  "streams a chapter proposal without waiting for approval (%s)",
  async (writeApprovalMode) => {
    const f = fixture();
    const controller = new AbortController();
    const results: unknown[] = [];
    answerPrompt.mockImplementationOnce(async (connection) => {
      const [{ call, tools }] = vi.mocked(openAntigravityMcp).mock.calls[0]!;
      expect(tools.some(({ name }) => name === "delete")).toBe(false);
      const permit = (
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
      expect(
        await permit("write_file", "edit", "native-edit", {
          path: "materials/a.md"
        })
      ).toEqual({ outcome: { outcome: "selected", optionId: "reject" } });
      const invoke = async (name: string, id: string, args: object) => {
        expect(
          await permit(`mcp_deepwrite_${name}`, "other", id, args)
        ).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
        results.push(await call(name, args));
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
    expect(acpRequests).toHaveBeenCalledWith(
      "session/prompt",
      expect.objectContaining({
        prompt: expect.arrayContaining([
          { type: "text", text: expect.stringContaining("Review the outline") },
          {
            type: "text",
            text: "Current location: 第一卷 / 第一章\n\nWork instructions (AGENTS.md):\nSynthetic work instructions"
          }
        ])
      })
    );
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
