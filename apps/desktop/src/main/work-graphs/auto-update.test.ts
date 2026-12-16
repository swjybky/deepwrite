import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi, it, expect, afterEach } from "vitest";
import {
  createEnvelope,
  WorkGraphCommandEnvelopeSchema,
  WorkGraphDocumentSchema,
  WorkGraphUpdatedEventSchema,
  type WorkGraphAutoUpdateTrigger,
  type WorkGraphBookRef,
  type WorkGraphPatch,
  type SystemEventEnvelope
} from "@deepwrite/contracts";
import { WorkGraphStore } from "../../utilities/work-graphs/store";
import { withWorkGraphCommands } from "../../utilities/work-graphs/commands";
import { FolderCatalogStore } from "../../utilities/folder-catalog-store";
import { LongWorkspaceService } from "../../utilities/long-workspace-service";
import {
  WorkGraphAutoUpdateCoordinator,
  type GraphSnapshot
} from "./auto-update";
import { GraphCompletionSignals } from "./signals";
import { graphSources } from "./sources";
import { createGraphBridge } from "../../utilities/work-graphs/agent-bridge";

const roots: string[] = [];
async function temporary() {
  const root = await mkdtemp(join(tmpdir(), "graph-updates-"));
  roots.push(root);
  return root;
}
afterEach(async () => {
  vi.useRealTimers();
  for (const path of roots.splice(0))
    await rm(path, { recursive: true, force: true });
});

async function fixture(
  projectType: WorkGraphBookRef["projectType"],
  trigger: WorkGraphAutoUpdateTrigger,
  auto = false
) {
  const book = { projectId: "book", projectType };
  const root = await temporary();
  const store = new WorkGraphStore(async () => root);
  const graph = await store.create({
    book,
    kind: "character_relation",
    title: "Cast"
  });
  const target = { book, graphId: graph.id };
  const settings = {
    ...(await store.list({ book })).autoUpdate,
    trigger,
    enabledGraphIds: [graph.id],
    scriptPerSceneTrigger: true
  };
  if (auto) settings.applyMode = "auto_merge";
  await store.updateSettings({ book, settings });
  const unit = {
    unitId: "unit",
    kind: "body" as const,
    id: "draft",
    content: "a".repeat(settings.minDraftChars)
  };
  const state = {
    unitId: "unit",
    kind: "state" as const,
    id: "state",
    content: ""
  };
  const snapshot: GraphSnapshot = { documents: [unit, state] };
  const extract = vi.fn(async (): Promise<WorkGraphPatch> => ({
    summary: "Review"
  }));
  const manager = new WorkGraphAutoUpdateCoordinator({
    list: (i) => store.list(i),
    read: (i) => store.read(i),
    applyPatch: (i) => store.applyPatch(i),
    snapshot: async () => snapshot,
    extract
  });
  return {
    extract,
    store,
    settings,
    unit,
    state,
    snapshot,
    target,
    manager,
    signal: { book, trigger, unitId: "unit" }
  };
}
it("never starts manual updates implicitly and stages explicit requests", async () => {
  const f = await fixture("short", "manual");
  expect(await f.manager.trigger(f.signal)).toMatchObject({ scheduled: false });
  expect(f.extract).not.toHaveBeenCalled();
  expect(await f.manager.trigger({ ...f.signal, force: true })).toEqual({
    scheduled: true
  });
  expect((await f.store.read(f.target)).pendingPatch?.trigger).toBe("manual");
});
it.each(["long", "script", "short"] as const)(
  "gates manual %s drafts, compares SHA-256 including pending updates and bypasses size for AI",
  async (type) => {
    const f = await fixture(type, "on_unit_written");
    const input = { ...f.signal, cause: "manual-edit" as const };
    f.unit.content = f.unit.content.slice(1);
    expect(await f.manager.trigger(input)).toMatchObject({
      skippedReason: "below_minimum"
    });
    f.unit.content += "x";
    expect(await f.manager.trigger(input)).toEqual({ scheduled: true });
    const pending = (await f.store.read(f.target)).pendingPatch;
    expect(pending?.patch.sourceCursor?.documentHashes.draft).toMatch(
      /^[a-f0-9]{64}$/u
    );
    expect(await f.manager.trigger(input)).toEqual({
      scheduled: false,
      skippedReason: "unchanged"
    });
    f.unit.content = "new";
    expect(await f.manager.trigger({ ...input, cause: "accepted" })).toEqual({
      scheduled: true
    });
  }
);
it("merges committed chapters with history and deduplicates repeated commits", async () => {
  const f = await fixture("long", "on_continuity_settled", true);
  f.snapshot.committedThroughChapterId = "unit";
  await f.manager.trigger(f.signal);
  const doc = await f.store.read(f.target);
  expect(doc.sourceCursor.committedThroughChapterId).toBe("unit");
  expect(doc.pendingPatch).toBeFalsy();
  expect(await f.store.listHistory(f.target)).toHaveLength(1);
  expect(await f.manager.trigger(f.signal)).toMatchObject({
    skippedReason: "unchanged"
  });
});
it("requires a nonempty changed script state and rejects short continuity", async () => {
  const f = await fixture("script", "on_continuity_settled");
  expect((await f.manager.trigger(f.signal)).scheduled).toBe(false);
  f.state.content = "New secret";
  expect((await f.manager.trigger(f.signal)).scheduled).toBe(true);
  f.unit.content = "updated";
  expect((await f.manager.trigger(f.signal)).scheduled).toBe(false);
  const short = await fixture("short", "on_continuity_settled");
  expect((await short.manager.trigger(short.signal)).scheduled).toBe(false);
});
it("requires net scene growth and observes cooldown unless two headings were added", async () => {
  const f = await fixture("script", "on_unit_written");
  const input = { ...f.signal, cause: "scene" as const };
  f.unit.content = "1. INT. ROOM - DAY";
  expect(await f.manager.trigger(input)).toMatchObject({
    skippedReason: "cooldown"
  });
  f.unit.content += "\n2. EXT. ROAD - DAY";
  expect((await f.manager.trigger(input)).scheduled).toBe(true);
  f.unit.content += "\n3. EXT. PARK - DAY";
  expect(await f.manager.trigger(input)).toMatchObject({
    skippedReason: "cooldown"
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 181000);
  expect((await f.manager.trigger(input)).scheduled).toBe(true);
  f.unit.content += "\ninvalid heading";
  expect((await f.manager.trigger(input)).scheduled).toBe(false);
  await f.store.updateSettings({
    book: f.signal.book,
    settings: { ...f.settings, scriptPerSceneTrigger: false }
  });
  f.unit.content += "\n4. INT. ROOM - DAY\n5. EXT. PARK - DAY";
  expect((await f.manager.trigger(input)).scheduled).toBe(false);
});
it("serializes a book and coalesces a burst into one follow-up", async () => {
  const f = await fixture("short", "manual");
  let notify!: () => void;
  let resume!: () => void;
  const entered = new Promise<void>((resolve) => {
    notify = resolve;
  });
  const release = new Promise<void>((resolve) => {
    resume = resolve;
  });
  f.extract.mockImplementationOnce(async () => {
    notify();
    await release;
    return { summary: "First" };
  });
  const run = () => f.manager.trigger({ ...f.signal, force: true });
  const first = run();
  await entered;
  const burst = [run(), run(), run()];
  expect(f.extract).toHaveBeenCalledOnce();
  resume();
  await Promise.all([first, ...burst]);
  expect(f.extract).toHaveBeenCalledTimes(2);
});
it("debounces state saves, flushes switched drafts, and waits for AI drainage", async () => {
  vi.useFakeTimers();
  const trigger = vi.fn(async () => ({ scheduled: true }));
  const signals = new GraphCompletionSignals({ trigger }, async () => ({
    bookType: "script"
  }));
  const save = () =>
    signals.catalogDocument("b", "draft-section:e:character-state", "save");
  save();
  await vi.advanceTimersByTimeAsync(30000);
  save();
  await vi.advanceTimersByTimeAsync(59999);
  expect(trigger).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(trigger).toHaveBeenCalledOnce();
  signals.longDocument("l", "file_chapter_one:body", "save");
  signals.longDocument("l", "file_chapter_two:body", "read");
  await vi.advanceTimersByTimeAsync(0);
  expect(trigger).toHaveBeenCalledTimes(2);
  signals.longDocument("l", "file_chapter_two:body", "save");
  await vi.advanceTimersByTimeAsync(180000);
  expect(trigger).toHaveBeenCalledTimes(3);
  signals.waitForDrain("run");
  signals.catalogDocument("b", "draft-section:e:body", "save", "run");
  await vi.advanceTimersByTimeAsync(0);
  expect(trigger).toHaveBeenCalledTimes(3);
  signals.drained("run");
  await vi.advanceTimersByTimeAsync(0);
  expect(trigger).toHaveBeenCalledTimes(4);
});
it("loads saved episodes via Core and emits typed refresh events after successful mutations", async () => {
  const root = await temporary();
  const userDataPath = join(root, "data");
  const catalog = new FolderCatalogStore({ userDataPath });
  const { resource } = await catalog.createScriptBook(
    { title: "Pilot", genre: "悬疑" },
    join(root, "books")
  );
  const book = { projectType: "script" as const, projectId: resource.id };
  await catalog.saveDocument({
    bookId: resource.id,
    documentId: resource.draft.sections[0]!.body.id,
    content: "1. INT. ROOM - DAY\nALICE: Hi\nBOB: Hi"
  });
  const events: SystemEventEnvelope[] = [];
  const handler = withWorkGraphCommands(
    async () => catalog,
    new LongWorkspaceService({ userDataPath }),
    async (command) => {
      const payload =
        command.type === "catalog.index"
          ? await catalog.indexSnapshot()
          : command.type === "catalog.readDocument"
            ? await catalog.readDocument(command.payload)
            : command.type === "catalog.readWritingWorkspace"
              ? await catalog.readWritingWorkspace(command.payload, "run")
              : undefined;
      return { status: "accepted", requestId: command.id, payload };
    }
  );
  const core = async (
    command: import("@deepwrite/contracts").CommandEnvelope
  ) => handler(command, (e) => events.push(e));
  const bridge = createGraphBridge(book, "session", "run", "en-US", core);
  expect(await bridge.preparseScriptScenes?.()).toContain("ROOM");
  const snapshot = await graphSources(core).snapshot(book);
  expect(snapshot.documents.some((d) => d.content.includes("ALICE"))).toBe(
    true
  );
  const invoke = async (type: string, data: object) => {
    const r = await core(
      WorkGraphCommandEnvelopeSchema.parse(
        createEnvelope("workGraphs." + type, { book, ...data }, { id: "r" })
      )
    );
    if (r.status !== "accepted") throw new Error(r.error.message);
    return r.payload;
  };
  const graphId = WorkGraphDocumentSchema.parse(
    await invoke("create", { kind: "world_map", title: "Maps" })
  ).id;
  await invoke("applyPatch", {
    graphId,
    patch: { summary: "Pending" },
    stageOnly: true
  });
  await invoke("applyPatch", { graphId });
  await invoke("restoreHistory", { graphId, snapshotId: "snap_1" });
  await invoke("delete", { graphId });
  expect(
    events.map((e) => WorkGraphUpdatedEventSchema.parse(e).payload)
  ).toEqual(
    ["create", "stagePending", "applyPatch", "restoreHistory", "delete"].map(
      (reason) => ({ book, graphId, reason })
    )
  );
});

it("runs a silent isolated extras job through the saved profile and Pi faux runtime until drainage", async () => {
  const { ExtrasAgentConfigStore } =
    await import("../../extras/agents/config-store");
  const { runExtrasAgent } = await import("../../extras/agents/run-service");
  const { PiAgentRuntimeAdapter } =
    await import("@deepwrite/pi-runtime-adapter");
  const { toEventEnvelope } =
    await import("../../utilities/agent-event-envelope");
  const { BackgroundGraphRuns } = await import("./background");
  const { SystemEventEnvelopeSchema } = await import("@deepwrite/contracts");
  const runtime = new PiAgentRuntimeAdapter({ tokensPerSecond: 0 });
  const settings = new ExtrasAgentConfigStore(await temporary());
  const f = await fixture("script", "manual");
  const document = await f.store.read(f.target);
  const background = new BackgroundGraphRuns(async (command) => {
    if (command.type !== "extrasAgent.run")
      throw new Error("Unexpected request");
    return runExtrasAgent(
      {
        evaluationMode: true,
        configStore: () => settings,
        chatSources: {
          core: async () => {
            throw new Error("Unexpected Core call");
          },
          listModels: async () => ({}),
          queryUsage: async () => ({}),
          appVersion: () => "1"
        },
        acquireConversation: () => {
          throw new Error("Unexpected chat");
        },
        resolveModel: async () => undefined,
        resolveContextCompaction: async () => {
          throw new Error("Unexpected compaction");
        },
        activeRuns: new Map(),
        terminalRuns: new Set(),
        pendingUsageContexts: new Map(),
        requestAgent: async (request) => {
          if (request.type !== "agent.extras_run")
            throw new Error("Unexpected channel");
          const runId = "run";
          const { sessionId } = request.payload;
          for await (const event of runtime.startExtras({
            runId,
            spec: request.payload
          })) {
            const message = SystemEventEnvelopeSchema.parse(
              toEventEnvelope(event, sessionId)
            );
            expect(background.receive(message)).toBe(true);
          }
          expect(background.has(sessionId)).toBe(true);
          background.receive(
            SystemEventEnvelopeSchema.parse(
              createEnvelope(
                "agent.run_drained",
                { sessionId, runId, promptRequestId: request.id },
                {
                  id: "drain",
                  context: { sessionId, runId, correlationId: sessionId }
                }
              )
            )
          );
          return {
            status: "accepted",
            requestId: request.id,
            payload: {
              sessionId,
              runId,
              acceptedAt: new Date().toISOString(),
              runtime: runtime.describe()
            }
          };
        }
      },
      command
    );
  });
  const patch = await background.extract({
    document,
    evidence: "1. INT. LIBRARY - DAY\nAMY: Hi\nLEE: Hello"
  });
  expect(patch.addNodes?.map((n) => n.label)).toEqual(["AMY", "LEE"]);
});
