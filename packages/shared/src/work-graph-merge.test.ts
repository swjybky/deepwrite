import { expect, it } from "vitest";
import {
  applyWorkGraphPatch,
  computeWorkGraphCursorHash,
  nodeSuppressionKey,
  locationSuppressionKey,
  edgeSuppressionKey,
  routeSuppressionKey
} from "./work-graph-merge";
import {
  documentFor,
  network,
  geo,
  edge,
  route,
  node,
  location
} from "./work-graph-fixtures.test-support";
it("resolves regenerated IDs by reference and alias, preserving pins and redirecting edges", () => {
  const payload = network();
  const sourceRef = {
    workspace: "long",
    entityKind: "long_character",
    entityId: "hero"
  } as const;
  payload.nodes[0]!.sourceRef = sourceRef;
  payload.nodes[1]!.aliases = ["Bee"];
  const doc = documentFor(payload);
  const patch = {
    summary: "new chapter",
    addNodes: [
      { ...node("other"), sourceRef },
      { ...node("bee2"), label: " ＢＥＥ " },
      node("D")
    ],
    updateNodes: [
      { id: "A", position: { x: 0, y: 0, pinned: false }, subtitle: "Pilot" }
    ],
    addEdges: [
      { ...edge, id: "new", source: "other", target: "D" },
      { ...edge, id: "another", source: "bee2", target: "D" }
    ]
  };
  const result = applyWorkGraphPatch(doc, patch);
  expect(result.diffStats).toMatchObject({ addedNodes: 1, addedEdges: 2 });
  const p = result.document.payload;
  if (p.renderer !== "network") throw new Error();
  expect(p.nodes[0]).toMatchObject({
    subtitle: "Pilot",
    position: { x: 5, y: 9, pinned: true }
  });
  expect(p.nodes[3]?.position).not.toEqual(node("D").position);
  expect(p.edges.map((e) => e.source)).toEqual(["A", "A", "B"]);
  expect(payload.nodes).toHaveLength(3);
  expect(applyWorkGraphPatch(result.document, patch).diffStats).toEqual({
    addedNodes: 0,
    addedEdges: 0,
    updatedNodes: 0,
    updatedEdges: 0,
    removedNodes: 0,
    removedEdges: 0
  });
});
it("prevents resurrection and counts cascaded removals", () => {
  const doc = documentFor(network());
  const link = { ...edge, id: "blocked", source: "A", target: "C" };
  doc.suppressedKeys = [
    nodeSuppressionKey(node("D")),
    edgeSuppressionKey(link)
  ];
  const result = applyWorkGraphPatch(doc, {
    summary: "",
    addNodes: [node("D")],
    addEdges: [link],
    updateEdges: [{ id: link.id, description: "still blocked" }],
    removeNodeIds: ["B"]
  });
  expect(result.diffStats).toMatchObject({
    removedNodes: 1,
    removedEdges: 1,
    addedNodes: 0,
    addedEdges: 0
  });
});
it("merges map changes, suppresses routes and freezes user coordinates", () => {
  const doc = documentFor(geo());
  const blocked = { ...route, id: "r2", target: "C" };
  doc.suppressedKeys = [
    locationSuppressionKey(location("F")),
    routeSuppressionKey(blocked)
  ];
  const result = applyWorkGraphPatch(doc, {
    summary: "changes",
    addLocations: [
      location("F"),
      location("D"),
      { ...location("copy"), label: "a" }
    ],
    updateLocations: [{ id: "A", x: 250, pinned: false, sceneCount: 2 }],
    addRoutes: [blocked, { ...route, id: "r3", source: "copy", target: "D" }],
    removeRegionIds: ["r"],
    mapStyle: "minimal"
  });
  const p = result.document.payload;
  if (p.renderer !== "geo_map") throw new Error();
  expect(p.locations[0]).toMatchObject({
    x: 5,
    y: 9,
    pinned: true,
    sceneCount: 2
  });
  expect(p.locations.every((l) => !l.regionId)).toBe(true);
  expect(p.routes[1]?.source).toBe("A");
  expect(result.diffStats).toMatchObject({
    addedNodes: 1,
    addedEdges: 1,
    updatedNodes: 3
  });
});
it("hashes source progress independently of key order and processing time", () => {
  const cursor = { lastUpdatedAt: "t", documentHashes: { a: "1", b: "2" } };
  const hash = computeWorkGraphCursorHash(cursor);
  expect(
    computeWorkGraphCursorHash({
      lastUpdatedAt: "t2",
      documentHashes: { b: "2", a: "1" }
    })
  ).toBe(hash);
  expect(
    computeWorkGraphCursorHash({ ...cursor, episodeSceneCounts: { ep: 2 } })
  ).not.toBe(hash);
});
it("keeps distinct nodes from a shared document sourceRef separate", () => {
  const sharedDocRef = {
    workspace: "catalog" as const,
    entityKind: "document" as const,
    entityId: "character_design"
  };
  const doc = documentFor({ ...network(), nodes: [], edges: [] });
  const result = applyWorkGraphPatch(doc, {
    summary: "add cast from single text document",
    addNodes: [
      { ...node("lin"), label: "林澈", sourceRef: sharedDocRef },
      { ...node("shen"), label: "沈青岚", sourceRef: sharedDocRef }
    ],
    addEdges: [
      {
        id: "e1",
        source: "lin",
        target: "shen",
        label: "旧恋人",
        directed: false,
        polarity: "complex",
        strength: 3,
        origin: "agent"
      }
    ]
  });
  if (result.document.payload.renderer !== "network") throw new Error();
  expect(result.document.payload.nodes.map((n) => n.label)).toEqual([
    "林澈",
    "沈青岚"
  ]);
  expect(result.document.payload.edges).toHaveLength(1);
  expect(result.diffStats).toMatchObject({ addedNodes: 2, addedEdges: 1 });
});
it("unions node stages and persists generationPolicy across incremental patches", () => {
  const doc = documentFor({
    ...network(),
    nodes: [{ ...node("a"), roleTier: "protagonist", stages: ["第一卷"] }],
    edges: []
  });
  const result = applyWorkGraphPatch(doc, {
    summary: "update volume 2 appearances",
    generationPolicy: { excludePasserby: true },
    updateNodes: [{ id: "a", stages: ["第二卷"] }]
  });
  if (result.document.payload.renderer !== "network") throw new Error();
  expect(result.document.generationPolicy).toEqual({ excludePasserby: true });
  expect(result.document.payload.nodes[0]?.stages).toEqual([
    "第一卷",
    "第二卷"
  ]);
});
