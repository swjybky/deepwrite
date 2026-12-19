import { describe, expect, it } from "vitest";
import { parseWorkGraphToolDetails } from "./work-graphs-check";

const validProposal = {
  kind: "work-graph-patch-proposal",
  book: { projectType: "long", projectId: "proj_1" },
  graphKind: "character_relation",
  title: "t",
  summary: "s",
  diffStats: {
    addedNodes: 1,
    updatedNodes: 0,
    removedNodes: 0,
    addedEdges: 0,
    updatedEdges: 0,
    removedEdges: 0
  },
  summaryLines: ["a"],
  patch: { summary: "p" }
};

describe("parseWorkGraphToolDetails", () => {
  it("接受合法 proposal", () => {
    expect(parseWorkGraphToolDetails(validProposal)).toBeDefined();
  });

  it("接受合法 applied", () => {
    const applied = {
      ...validProposal,
      kind: "work-graph-patch-applied",
      graphId: "graph_Ab-9_"
    };
    delete (applied as Record<string, unknown>).patch;
    expect(parseWorkGraphToolDetails(applied)).toBeDefined();
  });

  it("拒绝缺失必需字段", () => {
    expect(
      parseWorkGraphToolDetails({ ...validProposal, book: undefined })
    ).toBeUndefined();
    expect(
      parseWorkGraphToolDetails({ ...validProposal, diffStats: undefined })
    ).toBeUndefined();
    expect(
      parseWorkGraphToolDetails({ ...validProposal, title: "" })
    ).toBeUndefined();
  });

  it("拒绝非法 kind/graphId/patch", () => {
    expect(
      parseWorkGraphToolDetails({ ...validProposal, kind: "other" })
    ).toBeUndefined();
    expect(
      parseWorkGraphToolDetails({
        ...validProposal,
        kind: "work-graph-patch-applied",
        graphId: "graph bad id"
      })
    ).toBeUndefined();
  });

  it("拒绝非对象与数组", () => {
    expect(parseWorkGraphToolDetails(undefined)).toBeUndefined();
    expect(parseWorkGraphToolDetails("x")).toBeUndefined();
    expect(parseWorkGraphToolDetails([])).toBeUndefined();
  });
});
