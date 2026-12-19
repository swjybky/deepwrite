import { describe, expect, it } from "vitest";
import { WorkGraphToolDetailsSchema } from "./work-graphs";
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
  it("accepts a valid proposal", () => {
    expect(parseWorkGraphToolDetails(validProposal)).toBeDefined();
  });

  it("accepts an empty patch.summary like WorkGraphPatchSchema", () => {
    expect(
      parseWorkGraphToolDetails({
        ...validProposal,
        patch: { summary: "" }
      })
    ).toBeDefined();
  });

  it("accepts a valid applied result", () => {
    const applied = {
      ...validProposal,
      kind: "work-graph-patch-applied",
      graphId: "graph_Ab-9_"
    };
    delete (applied as Record<string, unknown>).patch;
    expect(parseWorkGraphToolDetails(applied)).toBeDefined();
  });

  it("rejects a missing required field", () => {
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

  it("rejects an invalid kind or graphId", () => {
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

  it("rejects non-objects and arrays", () => {
    expect(parseWorkGraphToolDetails(undefined)).toBeUndefined();
    expect(parseWorkGraphToolDetails("x")).toBeUndefined();
    expect(parseWorkGraphToolDetails([])).toBeUndefined();
  });

  // The hand-written check must never drop a payload the Zod schema accepts:
  // it is deliberately shallower (extra keys, untrimmed ids, loose arrays),
  // but the acceptance set has to stay a superset of WorkGraphToolDetailsSchema.
  it("accepts every input the Zod schema accepts", () => {
    const maxLengthId = "x".repeat(512);
    const maxGraphId = `graph_${"a".repeat(122)}`;
    const zodAccepted = [
      validProposal,
      { ...validProposal, title: maxLengthId },
      {
        ...validProposal,
        book: { projectType: "mystery", projectId: maxLengthId }
      },
      { ...validProposal, patch: { summary: "" } },
      { ...validProposal, summaryLines: [] },
      {
        ...validProposal,
        diffStats: {
          addedNodes: 0,
          updatedNodes: 0,
          removedNodes: 0,
          addedEdges: 0,
          updatedEdges: 0,
          removedEdges: 0
        }
      },
      { ...validProposal, description: "" },
      { ...validProposal, graphId: maxGraphId },
      { ...validProposal, graphId: undefined },
      {
        book: validProposal.book,
        kind: "work-graph-patch-applied",
        graphKind: validProposal.graphKind,
        title: validProposal.title,
        summary: validProposal.summary,
        diffStats: validProposal.diffStats,
        summaryLines: validProposal.summaryLines,
        graphId: maxGraphId
      },
      {
        book: validProposal.book,
        kind: "work-graph-patch-applied",
        graphKind: validProposal.graphKind,
        title: validProposal.title,
        summary: validProposal.summary,
        diffStats: validProposal.diffStats,
        summaryLines: validProposal.summaryLines,
        graphId: "graph_applied-1"
      }
    ];
    for (const input of zodAccepted) {
      expect(
        WorkGraphToolDetailsSchema.safeParse(input).success,
        JSON.stringify(input)
      ).toBe(true);
      expect(parseWorkGraphToolDetails(input)).toBeDefined();
    }
  });
});
