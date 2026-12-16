import { it, expect, vi } from "vitest";
import {
  defaultWorkGraphAutoUpdateSettings,
  type WorkGraphDocument,
  type WorkGraphPatch
} from "@deepwrite/contracts";
import {
  applyWorkGraphPatch,
  nodeSuppressionKey,
  parseScriptScenes,
  formatScriptPreparseSummary
} from "@deepwrite/shared";
import {
  documentFor,
  node,
  network,
  geo,
  edge
} from "../../../shared/src/work-graph-fixtures.test-support";
import { isWriteProposalEvent } from "../kernel/write-approval-gate";
import { assertProviderToolParameterSchema } from "../provider-tool-schema-compat";
import { toRuntimeEvents } from "../event-mapping";
import { buildWorkGraphTools, type WorkGraphToolBridge } from "./index";

function setup(
  mode: "auto-approve" | "request-approval",
  existing?: WorkGraphDocument
) {
  const book = { projectId: "book", projectType: "script" as const };
  let live = existing;
  const scenes = vi.fn(async () =>
    formatScriptPreparseSummary(
      parseScriptScenes([
        {
          episodeId: "ep",
          title: "Pilot",
          body: "1. INT. LIBRARY - DAY\nAMY: Hi\nLEE: Hey"
        }
      ]),
      "en-US"
    )
  );
  const create = vi.fn(
    async () => (live = documentFor({ ...network(), nodes: [], edges: [] }))
  );
  const apply = vi.fn(async ({ patch }: { patch: WorkGraphPatch }) => {
    const result = applyWorkGraphPatch(live!, patch);
    live = result.document;
    return result;
  });
  const bridge: WorkGraphToolBridge = {
    list: async () => ({
      graphs: live
        ? [
            {
              id: live.id,
              kind: live.kind,
              title: live.title,
              updatedAt: live.updatedAt,
              nodeCount: 3,
              edgeCount: 1,
              order: 0,
              hasPendingPatch: false
            }
          ]
        : [],
      schemaVersion: 1,
      autoUpdate: defaultWorkGraphAutoUpdateSettings("script")
    }),
    read: async (id) => (live?.id === id ? live : null),
    create,
    applyPatch: apply,
    preparseScriptScenes: scenes
  };
  const tools = buildWorkGraphTools({
    book,
    bridge,
    writeApprovalMode: mode,
    promptLocale: "en-US"
  });
  for (const tool of tools) {
    assertProviderToolParameterSchema(tool.name, tool.parameters);
  }
  return {
    create,
    apply,
    scenes,
    live: () => live,
    call: (name: string, input: object) =>
      tools.find((t) => t.name === name)!.execute("call", input)
  };
}
it("lists the graph index and includes script scene data in map reads", async () => {
  const { call, scenes } = setup("request-approval", documentFor(geo()));
  expect(JSON.stringify((await call("graph_list", {})).content)).toContain(
    "hasPendingPatch"
  );
  const read = await call("graph_read", { kind: "world_map" });
  expect(read.content[0]).toMatchObject({
    text: expect.stringContaining("LIBRARY")
  });
  expect(scenes).toHaveBeenCalledOnce();
  expect(JSON.stringify(read.content)).toContain("suppressedKeys");
  expect(JSON.stringify(read.content)).toContain("sourceCursor");
});
it("previews creation and projects the structured proposal without writing", async () => {
  const { create, apply, call } = setup("request-approval");
  const patch = {
    summary: "Cast",
    addNodes: [node("A"), node("B")],
    addEdges: [edge]
  };
  const result = await call("graph_propose_patch", {
    kind: "character_relation",
    title: "Cast",
    patch
  });
  expect(result.details).toMatchObject({
    kind: "work-graph-patch-proposal",
    patch,
    diffStats: { addedNodes: 2, addedEdges: 1 },
    summaryLines: ["Cast", "Nodes +2 ~0 -0", "Edges +1 ~0 -0"]
  });
  expect(result.details).not.toHaveProperty("graphId");
  expect(create).not.toHaveBeenCalled();
  expect(apply).not.toHaveBeenCalled();
  const events = toRuntimeEvents(
    {
      type: "tool_execution_end",
      toolName: "graph_propose_patch",
      toolCallId: "call",
      result,
      isError: false
    },
    { runId: "run", sessionId: "session" },
    { mode: "provider", provider: "test", model: "test" },
    "message"
  );
  expect(events.some(isWriteProposalEvent)).toBe(true);
  expect(events[0]).toMatchObject({
    type: "agent.tool_completed",
    payload: { details: result.details }
  });
});
it("validates before creation and applies an approved patch once", async () => {
  const { create, apply, call } = setup("auto-approve");
  await expect(
    call("graph_propose_patch", {
      kind: "character_relation",
      patch: { addNodes: [{}] }
    })
  ).rejects.toThrow();
  expect(create).not.toHaveBeenCalled();
  const { details } = await call("graph_propose_patch", {
    kind: "character_relation",
    patch: { summary: "New", addNodes: [node("Ada")] }
  });
  expect(details).toMatchObject({
    kind: "work-graph-patch-applied",
    graphId: "graph_1",
    diffStats: { addedNodes: 1 }
  });
  expect(create).toHaveBeenCalledOnce();
  expect(apply).toHaveBeenCalledOnce();
});
it("uses existing graphs and preserves pins and deletions in the applied diff", async () => {
  const doc = documentFor(network());
  doc.suppressedKeys = [nodeSuppressionKey(node("X"))];
  const { create, call, live } = setup("auto-approve", doc);
  const { details } = await call("graph_propose_patch", {
    kind: "character_relation",
    patch: {
      summary: "Cast",
      updateNodes: [
        { id: "A", subtitle: "lead", position: { x: 50, y: 90, pinned: false } }
      ],
      addNodes: [node("X"), node("Y")]
    }
  });
  expect(create).not.toHaveBeenCalled();
  expect(details).toMatchObject({
    diffStats: { addedNodes: 1, updatedNodes: 1 }
  });
  const payload = live()!.payload;
  if (payload.renderer !== "network") throw new Error();
  expect(payload.nodes.find((n) => n.id === "A")?.position).toEqual(
    node("A", true).position
  );
  expect(payload.nodes.map((n) => n.id)).not.toContain("X");
});
