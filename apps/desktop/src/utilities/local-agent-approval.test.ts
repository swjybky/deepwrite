import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  LocalAgentProvider,
  LocalAgentRuntime
} from "@deepwrite/contracts";
import type {
  AgentRunInput,
  AgentRuntimeEvent
} from "@deepwrite/pi-runtime-adapter";
import {
  committedFixtureIndex,
  createLongWorkspaceNavigationSnapshot,
  documentExecutor,
  profile,
  workspace
} from "../../../../packages/pi-runtime-adapter/src/long-agent-tools.test-support";
import { AgentUserInputBroker } from "../../../../packages/pi-runtime-adapter/src/user-input-broker";
import type { LocalSdkRun } from "./local-agent-sdk";
import { runLocalAgent } from "./local-agent-run";

const sdk = vi.hoisted(() => vi.fn<(input: LocalSdkRun) => Promise<void>>());
vi.mock("./local-codex", () => ({ runCodex: sdk, inspectCodex: vi.fn() }));
vi.mock("./local-claude", () => ({ runClaude: sdk, inspectClaude: vi.fn() }));
vi.mock("./local-pi", () => ({ runPi: sdk, inspectPi: vi.fn() }));
vi.mock("./local-agent-context", () => ({
  readLocalAgentContext: vi.fn(async () => ({ references: "" }))
}));

const ids = { runId: "run-review", sessionId: "session-review" };
const providers = ["codex", "claude-code", "pi"] as const;

function fixture(provider: LocalAgentProvider, signal?: AbortSignal) {
  const index = committedFixtureIndex();
  const longWorkspace = workspace("long", "continuity_ledger", "chapter_one");
  longWorkspace.navigation = createLongWorkspaceNavigationSnapshot(index);
  const input: AgentRunInput = {
    ...ids,
    prompt: "Delete the latest continuity record",
    workspaceContext: { longWorkspace },
    longAgentProfile: profile("long"),
    longCommandExecutor: documentExecutor(index),
    writeApprovalMode: "auto-approve",
    ...(signal ? { signal } : {})
  };
  const selection = { provider, model: "fake-model" };
  const launch: LocalAgentRuntime = {
    provider,
    version: "1.0.0",
    identity: "fake",
    executable: "test",
    bridgeCommand: "test",
    bridgeEntry: "test",
    rules: "main",
    members: [],
    tmp: "/tmp",
    cwd: "/tmp/works/longbook_tools",
    workId: "longbook_tools",
    activePaths: []
  };
  const broker = new AgentUserInputBroker();
  return {
    broker,
    events: runLocalAgent(
      input,
      selection,
      launch,
      { ...selection, mode: "provider" },
      { waitForUserInput: broker.wait.bind(broker) }
    )
  };
}

beforeEach(() => sdk.mockReset());
afterEach(() => vi.restoreAllMocks());

describe("local agent mandatory approval", () => {
  it.each(providers)(
    "stops %s instead of continuing after the approval deadline",
    async (provider) => {
      const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
        originalTimeout(ms === 45_000 || ms === 80_000 ? 30 : ms)
      );
      let continued = false;
      let result: Awaited<ReturnType<LocalSdkRun["call"]>> | undefined;
      sdk.mockImplementationOnce(async (run) => {
        result = await run.call("delete", { id: "commit_one" });
        continued = !run.signal.aborted;
        if (continued) run.text("Model continued after review timed out");
        run.signal.throwIfAborted();
      });
      const { events: stream } = fixture(provider);
      const events: AgentRuntimeEvent[] = [];
      for await (const event of stream) events.push(event);

      expect(
        events.some(
          (event) => event.type === "long.ledger_commit_delete_proposal"
        )
      ).toBe(true);
      expect(
        events.some((event) => event.type === "agent.user_input_requested")
      ).toBe(true);
      expect(continued).toBe(false);
      expect(result?.isError).toBe(true);
      expect(events.at(-1)).toMatchObject({
        type: "agent.error",
        payload: { code: "local_agent.approval" }
      });
    }
  );

  it.each(providers)(
    "cancels %s while a decision is pending",
    async (provider) => {
      const abort = new AbortController();
      let continued = false;
      sdk.mockImplementationOnce(async (run) => {
        await run.call("delete", { id: "commit_one" });
        continued = !run.signal.aborted;
        run.signal.throwIfAborted();
      });
      const { events: stream } = fixture(provider, abort.signal);
      const events: AgentRuntimeEvent[] = [];
      for await (const event of stream) {
        events.push(event);
        if (event.type === "agent.user_input_requested") abort.abort();
      }

      expect(continued).toBe(false);
      expect(
        events.some(
          (event) => event.type === "long.ledger_commit_delete_proposal"
        )
      ).toBe(true);
      expect(events.at(-1)).toMatchObject({
        type: "agent.error",
        payload: { code: "pi_agent.aborted" }
      });
    }
  );

  it.each(providers)(
    "does not finish %s if the SDK returns before its submitted review settles",
    async (provider) => {
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
        timeout(ms === 45_000 || ms === 80_000 ? 30 : ms)
      );
      let reviewStarted!: () => void;
      const requested = new Promise<void>((resolve) => {
        reviewStarted = resolve;
      });
      sdk.mockImplementationOnce(async (run) => {
        void run.call("delete", { id: "commit_one" });
        await requested;
      });
      const { events: stream } = fixture(provider);
      const events: AgentRuntimeEvent[] = [];
      for await (const event of stream) {
        events.push(event);
        if (event.type === "agent.user_input_requested") reviewStarted();
      }

      expect(
        events.some(
          (event) => event.type === "long.ledger_commit_delete_proposal"
        )
      ).toBe(true);
      expect(events.at(-1)).toMatchObject({
        type: "agent.error",
        payload: { code: "local_agent.approval" }
      });
    }
  );

  it.each(providers)(
    "delivers %s the user's decision before it continues",
    async (provider) => {
      let result: Awaited<ReturnType<LocalSdkRun["call"]>> | undefined;
      sdk.mockImplementationOnce(async (run) => {
        result = await run.call("delete", { id: "commit_one" });
        run.signal.throwIfAborted();
        run.text("Review received");
      });
      const { broker, events: stream } = fixture(provider);
      const events: AgentRuntimeEvent[] = [];
      for await (const event of stream) {
        events.push(event);
        if (event.type === "agent.user_input_requested") {
          broker.resolve({
            ...ids,
            requestId: event.payload.requestId,
            answers: [{ id: "write_approval", text: "settled" }],
            writeApproval: {
              items: [{ title: "Ledger record", status: "rejected" }]
            }
          });
        }
      }

      expect(result?.content[0]?.text).toContain("Ledger record");
      expect(result?.content[0]?.text).toContain("拒绝");
      expect(events.at(-1)).toMatchObject({ type: "agent.completed" });
    }
  );
});
