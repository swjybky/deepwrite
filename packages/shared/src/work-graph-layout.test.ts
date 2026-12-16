import { it, expect } from "vitest";
import {
  layoutNetworkGraph,
  layoutGeoMap,
  exportWorkGraphToMarkdown
} from "./work-graph-layout";
import {
  documentFor,
  geo,
  network,
  node
} from "./work-graph-fixtures.test-support";
it.each(["force_cluster", "radial_ego", "hierarchical"] as const)(
  "keeps pinned nodes and separates labels in %s",
  (layoutMode) => {
    const payload = network();
    payload.layoutMode = layoutMode;
    payload.nodes.push(...Array.from({ length: 20 }, (_, i) => node("n" + i)));
    const original = structuredClone(payload);
    const result = layoutNetworkGraph(payload);
    expect(result).toEqual(layoutNetworkGraph(payload));
    expect(payload).toEqual(original);
    expect(result.nodes[0]).toEqual(payload.nodes[0]);
    expect(
      layoutNetworkGraph(payload, { unlockAll: true }).nodes[0]?.position
    ).not.toEqual(payload.nodes[0]?.position);
    result.nodes.forEach(({ position: p }, i) => {
      for (const { position: q } of result.nodes.slice(i + 1))
        expect(Math.hypot(q.x - p.x, q.y - p.y)).toBeGreaterThanOrEqual(80);
    });
  }
);
it("uses region space and preserves pinned map coordinates", () => {
  const payload = geo(),
    result = layoutGeoMap(payload);
  expect(result).toEqual(layoutGeoMap(payload));
  expect(result.locations[0]).toEqual(payload.locations[0]);
  for (const { x, y } of result.locations.slice(1))
    expect(x >= 200 && x <= 800 && y >= 200 && y <= 800).toBe(true);
  expect(result.locations[1]?.x).not.toEqual(result.locations[2]?.x);
  expect(layoutGeoMap(payload, { unlockAll: true }).locations[0]?.pinned).toBe(
    false
  );
});
it("exports readable bilingual group and route summaries", () => {
  const en = exportWorkGraphToMarkdown(documentFor(network()), "en-US");
  expect(en).toContain("Cast");
  expect(en).toContain("A ↔ B · friends");
  const zh = exportWorkGraphToMarkdown(documentFor(geo()), "zh-CN");
  expect(zh).toContain("区域");
  expect(zh).toContain("A → B · Canal");
});
