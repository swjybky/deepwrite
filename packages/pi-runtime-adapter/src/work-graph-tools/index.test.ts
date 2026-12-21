import { it, expect, vi } from "vitest";
import { validateToolArguments, type JsonObject } from "@earendil-works/pi-ai";
import {
  emptyWorkGraphPayload,
  type WorkGraphDocument,
  type WorkGraphKind,
  type WorkGraphPatch,
  type WorkGraphSourceCursor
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
  geo
} from "../../../shared/src/work-graph-fixtures.test-support";
import { isWriteProposalEvent } from "../kernel/write-approval-gate";
import { assertProviderToolParameterSchema } from "../provider-tool-schema-compat";
import { toRuntimeEvents } from "../event-mapping";
import { buildWorkGraphTools, type WorkGraphToolBridge } from "./index";

function setup(
  mode: "auto-approve" | "request-approval",
  existing?: WorkGraphDocument,
  changedResult?: { evidence: string; sourceCursor: WorkGraphSourceCursor },
  projectType: "script" | "long" | "short" = "script"
) {
  const book = { projectId: "book", projectType };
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
    async ({ kind, title }: { kind: WorkGraphKind; title: string }) =>
      (live = {
        ...documentFor(emptyWorkGraphPayload(kind)),
        kind,
        title
      })
  );
  const apply = vi.fn(async ({ patch }: { patch: WorkGraphPatch }) => {
    const result = applyWorkGraphPatch(live!, patch);
    // Like the store, every applied patch yields a new version.
    live = {
      ...result.document,
      updatedAt: new Date(Date.parse(live!.updatedAt) + 1000).toISOString()
    };
    return { ...result, document: live };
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
    call: async (name: string, input: JsonObject) => {
      const tool = tools.find((t) => t.name === name)!;
      const args = validateToolArguments(tool, {
        type: "toolCall",
        id: "call",
        name,
        arguments: input
      });
      return tool.execute("call", args);
    }
  };
}

it("exposes slim provider-portable schemas split by graph renderer without storage boilerplate", () => {
  const tools = buildWorkGraphTools({
    book: { projectId: "book", projectType: "long" },
    bridge: {} as WorkGraphToolBridge,
    writeApprovalMode: "auto-approve"
  });
  expect(tools.map((t) => t.name)).toEqual([
    "graph_list",
    "graph_read",
    "graph_propose_network",
    "graph_propose_map"
  ]);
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
  for (const tool of tools) {
    assertProviderToolParameterSchema(tool.name, tool.parameters);
    walk(tool.parameters, tool.name);
  }
  expect(arrayItems).toEqual([]);
  expect(booleans).toEqual([]);

  const netText = JSON.stringify(
    tools.find((t) => t.name === "graph_propose_network")!.parameters
  );
  const mapText = JSON.stringify(
    tools.find((t) => t.name === "graph_propose_map")!.parameters
  );
  for (const forbidden of [
    '"origin"',
    '"position"',
    '"pin_state"',
    '"pinned"',
    '"source_status"',
    '"sourceMissing"',
    '"polygon"',
    '"labelAnchor"',
    '"addNodes"',
    '"updateNodes"'
  ]) {
    expect(netText).not.toContain(forbidden);
    expect(mapText).not.toContain(forbidden);
  }
  expect(netText).not.toContain('"locations"');
  expect(mapText).not.toContain('"edges"');
});

it("lists graphs and returns a slim semantic projection on read alongside changed sources and scenes", async () => {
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
  const text = (read.content[0] as { text: string }).text;
  expect(text).toContain("LIBRARY");
  expect(text).toContain("New scene text");
  expect(text).toContain('"region":"North"');
  expect(scenes).toHaveBeenCalledOnce();
  expect(changedSources).toHaveBeenCalledOnce();
  // Storage & layout noise must stay out of LLM context.
  for (const noise of [
    "documentHashes",
    "suppressedKeys",
    "sourceCursor",
    "polygon",
    "labelAnchor",
    '"pinned"',
    '"pin_state"',
    '"origin"'
  ]) {
    expect(text).not.toContain(noise);
  }
});

it("compiles minimal semantic network input into a canonical proposal with auto-IDs, auto-groups and label endpoints", async () => {
  const { create, apply, call } = setup(
    "request-approval",
    undefined,
    undefined,
    "long"
  );
  const result = await call("graph_propose_network", {
    kind: "character_relation",
    title: "Cast",
    summary: "Cast",
    nodes: [
      {
        label: "Alice",
        group: "Leads",
        importance: 3,
        source_id: "char_alice"
      },
      { label: "Bob", group: "Leads" }
    ],
    edges: [
      {
        source: "Alice",
        target: "Bob",
        label: "mentors",
        polarity: "positive"
      }
    ]
  });
  expect(result.details).toMatchObject({
    kind: "work-graph-patch-proposal",
    diffStats: { addedNodes: 2, addedEdges: 1 },
    summaryLines: ["Cast", "Nodes +2 ~0 -0", "Edges +1 ~0 -0"]
  });
  expect(result.details).not.toHaveProperty("graphId");
  const patch = (result.details as { patch: WorkGraphPatch }).patch;
  expect(patch.addGroups).toHaveLength(1);
  expect(patch.addGroups![0]!.label).toBe("Leads");
  expect(patch.addNodes![0]).toMatchObject({
    label: "Alice",
    importance: 3,
    origin: "agent",
    sourceRef: {
      workspace: "long",
      entityKind: "long_character",
      entityId: "char_alice"
    }
  });
  expect(patch.addEdges![0]).toMatchObject({
    source: patch.addNodes![0]!.id,
    target: patch.addNodes![1]!.id,
    label: "mentors",
    directed: true,
    polarity: "positive",
    strength: 2,
    origin: "agent"
  });
  expect(create).not.toHaveBeenCalled();
  expect(apply).not.toHaveBeenCalled();

  const events = toRuntimeEvents(
    {
      type: "tool_execution_end",
      toolName: "graph_propose_network",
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
  await call("graph_read", { graph_id: doc.id, include: ["changed_sources"] });
  const result = await call("graph_propose_network", {
    graph_id: doc.id,
    summary: "Add Y",
    nodes: [{ label: "Y" }]
  });
  expect(changedSources).toHaveBeenCalledOnce();
  expect(result.details).toMatchObject({
    kind: "work-graph-patch-proposal",
    graphId: doc.id,
    expectedUpdatedAt: doc.updatedAt,
    beforePayload: doc.payload,
    patch: { summary: "Add Y", sourceCursor: cursor }
  });
});

it("keeps the sync position when the model edits a graph without reading changed sources", async () => {
  const doc = documentFor(network());
  const { call, changedSources } = setup("request-approval", doc, {
    evidence: "ch-2\nThey became enemies",
    sourceCursor: {
      lastUpdatedAt: new Date().toISOString(),
      documentHashes: { "ch-2": "def456" }
    }
  });
  await call("graph_read", { graph_id: doc.id });
  const result = await call("graph_propose_network", {
    graph_id: doc.id,
    summary: "Rename A",
    nodes: [{ id: "A", label: "Ada" }]
  });
  expect(changedSources).not.toHaveBeenCalled();
  expect(result.details).toMatchObject({ kind: "work-graph-patch-proposal" });
  expect(
    (result.details as { patch: WorkGraphPatch }).patch.sourceCursor
  ).toBeUndefined();
});

it("validates unknown edge endpoints with an actionable error and applies approved patches once", async () => {
  const { create, apply, call } = setup("auto-approve");
  await expect(
    call("graph_propose_network", {
      kind: "character_relation",
      summary: "Broken edge",
      nodes: [{ label: "Ada" }],
      edges: [{ source: "Ada", target: "Ghost", label: "knows" }]
    })
  ).rejects.toThrow("Ghost");
  expect(create).not.toHaveBeenCalled();

  const { details } = await call("graph_propose_network", {
    kind: "character_relation",
    summary: "New",
    nodes: [{ label: "Ada" }]
  });
  expect(details).toMatchObject({
    kind: "work-graph-patch-applied",
    graphId: "graph_1",
    diffStats: { addedNodes: 1 }
  });
  expect(create).toHaveBeenCalledOnce();
  expect(apply).toHaveBeenCalledOnce();
});

it("upserts existing network nodes while preserving pins and respecting suppressed keys", async () => {
  const doc = documentFor(network());
  doc.suppressedKeys = [nodeSuppressionKey(node("X"))];
  const { create, call, live } = setup("auto-approve", doc);
  await call("graph_read", { kind: "character_relation" });
  const { details } = await call("graph_propose_network", {
    kind: "character_relation",
    summary: "Cast",
    nodes: [{ label: "A", subtitle: "lead" }, { label: "X" }, { label: "Y" }]
  });
  expect(create).not.toHaveBeenCalled();
  expect(details).toMatchObject({
    diffStats: { addedNodes: 1, updatedNodes: 1 }
  });
  const payload = live()!.payload;
  if (payload.renderer !== "network") throw new Error();
  expect(payload.nodes.find((n) => n.id === "A")).toMatchObject({
    subtitle: "lead",
    position: node("A", true).position
  });
  expect(payload.nodes.map((n) => n.label)).not.toContain("X");
});

it("never lands a patch compiled from a stale or missing read on newer graph edits", async () => {
  const doc = documentFor(network());
  const { apply, call, live } = setup("auto-approve", doc);
  const propose = (summary: string) =>
    call("graph_propose_network", {
      graph_id: doc.id,
      summary,
      nodes: [{ label: "A", summary }]
    });

  const unread = await propose("Agent draft");
  expect(unread.details).toBeUndefined();
  expect(JSON.stringify(unread.content)).toContain("graph_read");

  await call("graph_read", { graph_id: doc.id });
  // The author saves a newer summary after the agent's read.
  doc.updatedAt = new Date(Date.parse(doc.updatedAt) + 60_000).toISOString();
  const stale = await propose("Agent draft");
  expect(stale.details).toBeUndefined();
  expect(JSON.stringify(stale.content)).toContain("changed after you read");
  expect(apply).not.toHaveBeenCalled();

  await call("graph_read", { graph_id: doc.id });
  expect((await propose("Merged")).details).toMatchObject({
    kind: "work-graph-patch-applied"
  });
  // Its own applied patch does not force another read.
  expect((await propose("Merged again")).details).toMatchObject({
    kind: "work-graph-patch-applied"
  });
  expect(apply).toHaveBeenCalledTimes(2);
  expect(live()!.updatedAt).not.toBe(doc.updatedAt);
});

it("builds a world map from semantic zones and labels without requiring polygons or coordinates", async () => {
  const { call, live } = setup("auto-approve", undefined, undefined, "long");
  const { details } = await call("graph_propose_map", {
    summary: "Initial world map",
    map_style: "parchment",
    regions: [
      { label: "Northern Wastes", zone: "north" },
      { label: "Southern Empire", zone: "south" }
    ],
    locations: [
      { label: "Frosthold", region: "Northern Wastes", category: "city" },
      { label: "Sunspire", region: "Southern Empire", category: "capital" }
    ],
    routes: [{ source: "Frosthold", target: "Sunspire", label: "King's Road" }]
  });
  expect(details).toMatchObject({
    kind: "work-graph-patch-applied",
    diffStats: { addedNodes: 2, addedEdges: 1 }
  });
  const payload = live()!.payload;
  if (payload.renderer !== "geo_map") throw new Error();
  expect(payload.regions).toHaveLength(2);
  const northRegion = payload.regions.find(
    (r) => r.label === "Northern Wastes"
  )!;
  const southRegion = payload.regions.find(
    (r) => r.label === "Southern Empire"
  )!;
  expect(northRegion.polygon.length).toBeGreaterThanOrEqual(4);
  expect(southRegion.polygon.length).toBeGreaterThanOrEqual(4);
  expect(northRegion.labelAnchor.y).toBeLessThan(southRegion.labelAnchor.y);
  expect(payload.routes[0]).toMatchObject({
    label: "King's Road",
    routeType: "road",
    origin: "agent"
  });
});

it("keeps distinct nodes separate when they reference a shared overview document source_id", async () => {
  const { call, live } = setup("auto-approve", undefined, undefined, "short");
  const { details } = await call("graph_propose_network", {
    kind: "character_relation",
    summary: "Cast from shared overview",
    nodes: [
      { label: "林默", source_id: "character_design" },
      { label: "苏晚", source_id: "character_design" },
      { label: "周沉", source_id: "character_design" }
    ],
    edges: [
      { source: "林默", target: "苏晚", label: "师徒" },
      { source: "林默", target: "周沉", label: "敌对", direction: "undirected" }
    ]
  });
  expect(details).toMatchObject({
    diffStats: { addedNodes: 3, addedEdges: 2 }
  });
  const payload = live()!.payload;
  if (payload.renderer !== "network") throw new Error();
  expect(payload.nodes.map((n) => n.label)).toEqual(["林默", "苏晚", "周沉"]);
  expect(
    payload.nodes.every((n) => n.sourceRef?.entityKind === "document")
  ).toBe(true);
});

it("rejects mismatched tool/graph renderer combinations clearly", async () => {
  const { call } = setup("auto-approve", documentFor(geo()));
  await expect(
    call("graph_propose_network", {
      graph_id: "graph_1",
      summary: "Wrong tool",
      nodes: [{ label: "Alice" }]
    })
  ).rejects.toThrow("graph_propose_map");
});

it("stores role_tier, stages and strips passerby nodes/edges when passerby_policy is exclude", async () => {
  const { call, live } = setup("auto-approve", undefined, undefined, "long");
  await call("graph_propose_network", {
    kind: "character_relation",
    summary: "Volume 1 cast without passersby",
    passerby_policy: "exclude",
    nodes: [
      { label: "林渊", role_tier: "protagonist", stages: ["第一卷"] },
      { label: "苏青", role_tier: "major_supporting", stages: ["第一卷"] },
      { label: "店小二", role_tier: "passerby", stages: ["第一卷"] }
    ],
    edges: [
      { source: "林渊", target: "苏青", label: "搭档", stage: "第一卷" },
      { source: "林渊", target: "店小二", label: "问路", stage: "第一卷" }
    ]
  });
  const doc = live()!;
  expect(doc.generationPolicy).toEqual({ excludePasserby: true });
  if (doc.payload.renderer !== "network") throw new Error();
  expect(doc.payload.nodes.map((n) => [n.label, n.roleTier, n.stages])).toEqual(
    [
      ["林渊", "protagonist", ["第一卷"]],
      ["苏青", "major_supporting", ["第一卷"]]
    ]
  );
  expect(doc.payload.edges).toHaveLength(1);
  const readOut = await call("graph_read", { kind: "character_relation" });
  const first = readOut.content[0];
  if (!first || first.type !== "text") throw new Error("Expected text content");
  const projected = JSON.parse(first.text);
  expect(projected.passerby_policy).toBe("exclude");
  expect(projected.nodes[0]).toMatchObject({
    label: "林渊",
    role_tier: "protagonist",
    stages: ["第一卷"]
  });
});

it("replaces stages on request and keeps existing passersby out when excluding", async () => {
  const { call, live } = setup("auto-approve", undefined, undefined, "long");
  await call("graph_propose_network", {
    kind: "character_relation",
    summary: "cast",
    nodes: [
      { label: "林渊", role_tier: "protagonist", stages: ["第一卷"] },
      { label: "店小二", role_tier: "passerby", stages: ["第一卷"] }
    ],
    edges: [{ source: "林渊", target: "店小二", label: "问路" }]
  });
  await call("graph_propose_network", {
    kind: "character_relation",
    summary: "fix volumes",
    stages_mode: "replace",
    nodes: [{ label: "林渊", stages: ["第二卷"] }]
  });
  let doc = live()!;
  if (doc.payload.renderer !== "network") throw new Error();
  expect(doc.payload.nodes.find((n) => n.label === "林渊")?.stages).toEqual([
    "第二卷"
  ]);

  await call("graph_propose_network", {
    kind: "character_relation",
    summary: "exclude passersby",
    passerby_policy: "exclude",
    nodes: [{ label: "苏青", role_tier: "major_supporting" }],
    edges: [
      { source: "林渊", target: "苏青", label: "搭档" },
      { source: "苏青", target: "店小二", label: "打听" }
    ]
  });
  doc = live()!;
  if (doc.payload.renderer !== "network") throw new Error();
  expect(doc.payload.nodes.map((n) => n.label).sort()).toEqual(
    ["林渊", "苏青"].sort()
  );
  expect(doc.payload.edges.map((e) => e.label)).toEqual(["搭档"]);
});
