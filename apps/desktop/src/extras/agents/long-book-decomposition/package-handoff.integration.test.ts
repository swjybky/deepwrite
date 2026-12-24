import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import {
  CommandEnvelopeSchema,
  createEnvelope,
  type CommandEnvelope,
  type CommandResult,
  type DeepWriteApi,
  type LongBookDecompositionJob,
  type SystemEventEnvelope
} from "@deepwrite/contracts";
import { createExtrasAgentService, type ExtrasAgentCommandContext } from "..";
import { withDecompositionCommands } from "../../../utilities/long-book-decomposition/commands";
import { decompositionFixture } from "../../../utilities/long-book-decomposition/test-support";
import { cleanupDecompositionRoots } from "../../../utilities/long-book-decomposition/fixture-cleanup.test-support";
import { useLongBookDecomposition } from "../../../renderer/src/extras/long-book-decomposition/useLongBookDecomposition";
import { model } from "../../../renderer/src/extras/long-book-decomposition/engine.test-support";
import { longBookDecompositionApi } from "../../../preload/long-book-decomposition-api";

const bridge = vi.hoisted(() => ({
  send: undefined as
    ((type: string, payload: unknown) => Promise<unknown>) | undefined
}));
vi.mock("electron", () => ({ utilityProcess: { fork: vi.fn() } }));
vi.mock("../../../preload/command", () => ({
  callCommand: (type: string, payload: unknown = {}) =>
    bridge.send!(type, payload)
}));

const roots: string[] = [];
const cleanups: Array<() => void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  await cleanupDecompositionRoots(roots);
});

type Run = { sessionId: string; runId: string };

/**
 * The page controller, Main and Core as they run in the app. Only the Agent
 * is a stand-in: its runs end without saving, so a healthy task retries its
 * package three times and then reports the failed unit.
 */
async function app(startAgent: (run: Run, index: number) => Promise<void>) {
  const f = await decompositionFixture("materials");
  roots.push(f.root);
  const core = withDecompositionCommands(
    f.userDataPath,
    async () => f.catalog,
    f.longs,
    async () => {
      throw new Error("不应派发其他命令");
    }
  );
  const activeRuns: ExtrasAgentCommandContext["activeRuns"] = new Map();
  const terminalRuns = new Set<string>();
  const runtime = {
    provider: "test",
    model: "faux",
    mode: "provider"
  } as const;
  let runs = 0;
  const context = {
    activeRuns,
    terminalRuns,
    pendingUsageContexts: new Map(),
    evaluationMode: true,
    getWorkspaceDirectory: async () => f.root,
    core,
    coreLong: core,
    resolveModel: async () => undefined,
    resolveContextCompaction: async () => ({
      contextCompactionSettings: { enabled: false, budgetTokens: 16_000 }
    }),
    acquireConversation: () => () => undefined,
    requestAgent: async (command: CommandEnvelope): Promise<CommandResult> => {
      if (command.type !== "agent.extras_run")
        throw new Error("不应派发其他命令");
      const { sessionId } = command.payload;
      const run = { sessionId, runId: `run_${++runs}` };
      await startAgent(run, runs);
      return {
        status: "accepted",
        requestId: command.id,
        payload: { ...run, acceptedAt: new Date().toISOString(), runtime }
      };
    }
  } as unknown as ExtrasAgentCommandContext;
  const main = createExtrasAgentService(join(f.root, "config"));
  let sequence = 0;
  const send = async (
    type: string,
    payload: unknown,
    session: { sessionId?: string } = {}
  ): Promise<unknown> => {
    const id = `cmd_handoff_${++sequence}`;
    const result = await main.handle(
      context,
      CommandEnvelopeSchema.parse(
        createEnvelope(type, payload, {
          id,
          context: { correlationId: id, ...session }
        })
      )
    );
    if (result?.status !== "accepted")
      throw new Error(result?.error.message ?? `未处理的命令：${type}`);
    return result.payload;
  };
  bridge.send = send;
  const api = {
    longBookDecomposition: longBookDecompositionApi,
    extrasAgents: {
      run: (input: { sessionId: string }) =>
        send("extrasAgent.run", input, { sessionId: input.sessionId })
    },
    session: { abort: async () => undefined }
  } as unknown as DeepWriteApi;
  const openPage = () => {
    const controller = useLongBookDecomposition({ api: () => api });
    controller.setConfiguredModels([{ ...model, id: "faux" }]);
    cleanups.push(() => controller.dispose());
    return controller;
  };
  const page = openPage();
  const emit = (type: string, run: Run, payload = {}) =>
    page.handleEvent({
      type,
      payload: { ...run, ...payload }
    } as unknown as SystemEventEnvelope);
  return {
    jobId: f.job.id,
    page,
    openPage,
    runCount: () => runs,
    stored: (): Promise<LongBookDecompositionJob> =>
      f.service.state.load(f.job.id),
    save: (run: Run) =>
      emit("extras_agent.output_updated", run, { output: {} }),
    /** The run ends and drains, so Main no longer lists it. */
    end(run: Run) {
      terminalRuns.add(run.runId);
      activeRuns.delete(run.runId);
      emit("agent.message_completed", run, {
        content: "",
        stopReason: "stop"
      });
    }
  };
}

function expectRetriedToTheLimit(
  job: LongBookDecompositionJob | null,
  runs: number
) {
  expect(job).toMatchObject({
    status: "failed",
    units: { "chunk:1": { status: "failed", attempts: 3 } }
  });
  expect(runs).toBe(3);
}

it("运行在界面收到受理结果前就结束，任务照常收尾并继续下一个工作包", async () => {
  const f = await app(async (run) => f.end(run));
  await f.page.selectJob(f.jobId);
  await f.page.run();
  expectRetriedToTheLimit(f.page.job.value, f.runCount());
});

it("上一个工作包的刷新落在新工作包已认领、运行未登记时，任务不会自己停止", async () => {
  const seen: string[] = [];
  const f = await app(async (run, index) => {
    if (index === 2) {
      // The refresh queued by the first package's last save lands here.
      await vi.waitFor(() => expect(refreshed).toHaveBeenCalled(), 5000);
      await refreshed.mock.results[0]!.value;
      seen.push((await f.stored()).status);
    }
    setTimeout(() => {
      if (index === 1) {
        f.save(run);
        refreshed.mockClear();
      }
      f.end(run);
    }, 20);
  });
  const refreshed = vi.spyOn(longBookDecompositionApi, "getJob");
  cleanups.push(() => refreshed.mockRestore());
  await f.page.selectJob(f.jobId);
  await f.page.run();
  expect(seen).toEqual(["running"]);
  expectRetriedToTheLimit(f.page.job.value, f.runCount());
});

it("应用重启后，上次中断的工作包恢复为可继续", async () => {
  let started!: () => void;
  const interrupted = new Promise<void>((resolve) => (started = resolve));
  const f = await app(async () => {
    started();
    await new Promise(() => undefined);
  });
  await f.page.selectJob(f.jobId);
  void f.page.run();
  await interrupted;
  expect((await f.stored()).status).toBe("running");
  f.page.dispose();

  const reopened = f.openPage();
  await reopened.selectJob(f.jobId);
  expect(reopened.job.value).toMatchObject({
    status: "stopped",
    units: { "chunk:1": { status: "pending" } }
  });
  expect((await f.stored()).activeAttemptId).toBeUndefined();
});
