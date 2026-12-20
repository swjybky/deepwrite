import { it, expect, vi } from "vitest";
import { validateToolArguments, type JsonObject } from "@earendil-works/pi-ai";
import type {
  WorkGraphDocument,
  WorkGraphPatch,
  WorkGraphSourceCursor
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
import { toToolModes } from "./tool-modes";

function setup(
  mode: "auto-approve" | "request-approval",
  existing?: WorkGraphDocument,
  changedResult?: { evidence: string; sourceCursor: WorkGraphSourceCursor }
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
  const changedSources = changedResult
    ? vi.fn(async () => changedResult)
    : undefined;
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
              order: 0
            }
          ]
        : [],
      schemaVersion: 1
    }),
    read: async (id) => (live?.id === id ? live : null),
    create,
    applyPatch: apply,
    ...(changedSources ? { changedSources } : {}),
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
    changedSources,
    live: () => live,
    // Validate like the provider loop does, so tests use the tool-facing shape.
    call: async (name: string, input: object) => {
      const tool = tools.find((t) => t.name === name)!;
      const args = validateToolArguments(tool, {
        type: "toolCall",
        id: "call",
        name,
        arguments: toToolModes(input) as JsonObject
      });
      return tool.execute("call", args);
    }
  };
}
it("exposes provider-portable schemas without tuple items or booleans", () => {
  const tools = buildWorkGraphTools({
    book: { projectId: "book", projectType: "long" },
    bridge: {} as WorkGraphToolBridge,
    writeApprovalMode: "auto-approve"
  });
  const propose = tools.find((tool) => tool.name === "graph_propose_patch")!;
  const arrayItems: string[] = [];
  const booleans: string[] = [];
  const walk = (value: unknown, path: string): void => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${path}/${index}`));
      return;
    }
    if (!value || typeof value !== "object") return;
    if ((value as { type?: unknown }).type === "boolean") booleans.push(path);
    for (const [key, child] of Object.entries(value)) {
      if (key === "items" && Array.isArray(child)) arrayItems.push(path);
      walk(child, `${path}/${key}`);
    }
  };
  for (const tool of tools) walk(tool.parameters, tool.name);
  expect(arrayItems).toEqual([]);
  expect(booleans).toEqual([]);

  type Node = { properties: Record<string, Node>; items: Node };
  const patch = (propose.parameters as unknown as Node).properties.patch!;
  expect(
    patch.properties.addRegions!.items.properties.polygon!.items
  ).toMatchObject({
    type: "array",
    items: { type: "number" },
    minItems: 2,
    maxItems: 2
  });
  const addNode = patch.properties.addNodes!.items;
  const position = addNode.properties.position as Node & { required: string[] };
  expect(position.properties.pin_state).toMatchObject({
    type: "string",
    enum: ["pinned", "free"]
  });
  expect(position.required).toContain("pin_state");
  expect(addNode.properties.source_status).toMatchObject({
    enum: ["missing", "present"]
  });
  expect(patch.properties.addEdges!.items.properties.direction).toMatchObject({
    enum: ["directed", "undirected"]
  });
});
it("lists the graph index and includes script scene data and changed sources in reads", async () => {
  const cursor: WorkGraphSourceCursor = {
    lastUpdatedAt: new Date().toISOString(),
    documentHashes: { "ch-1": "abc123" }
  };
  const { call, scenes, changedSources } = setup(
    "request-approval",
    documentFor(geo()),
    { evidence: "ch-1\nNew scene text", sourceCursor: cursor }
  );
  expect(JSON.stringify((await call("graph_list", {})).content)).toContain(
    "nodeCount"
  );
  const read = await call("graph_read", {
    kind: "world_map",
    include: ["changed_sources"]
  });
  expect(read.content[0]).toMatchObject({
    text: expect.stringContaining("LIBRARY")
  });
  expect(read.content[0]).toMatchObject({
    text: expect.stringContaining("New scene text")
  });
  expect(scenes).toHaveBeenCalledOnce();
  expect(changedSources).toHaveBeenCalledOnce();
  expect(JSON.stringify(read.content)).toContain("suppressedKeys");
  expect(JSON.stringify(read.content)).toContain("sourceCursor");
  const text = (read.content[0] as { text: string }).text;
  expect(text).toContain('"pin_state":"free"');
  expect(text).not.toContain('"pinned":');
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
it("attaches expectedUpdatedAt and sourceCursor to proposals for existing graphs", async () => {
  const doc = documentFor(network());
  const cursor: WorkGraphSourceCursor = {
    lastUpdatedAt: new Date().toISOString(),
    documentHashes: { "ch-2": "def456" }
  };
  const { call, changedSources } = setup("request-approval", doc, {
    evidence: "ch-2\nUpdated chapter",
    sourceCursor: cursor
  });
  const result = await call("graph_propose_patch", {
    graph_id: doc.id,
    patch: { summary: "Add Y", addNodes: [node("Y")] }
  });
  expect(changedSources).toHaveBeenCalledWith(doc.id, undefined);
  expect(result.details).toMatchObject({
    kind: "work-graph-patch-proposal",
    graphId: doc.id,
    expectedUpdatedAt: doc.updatedAt,
    beforePayload: doc.payload,
    patch: { summary: "Add Y", sourceCursor: cursor }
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
