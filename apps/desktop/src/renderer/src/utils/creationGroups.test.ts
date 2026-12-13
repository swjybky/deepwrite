import { describe, expect, it } from "vitest";
import {
  assignCreationBook,
  groupCreationNodes,
  parseCreationGroups
} from "./creationGroups";

function sampleGroups() {
  return [
    {
      id: "notes",
      name: "Notes",
      collapsed: true,
      bookIds: ["a", "b", "pinned"]
    },
    { id: "drafts", name: "Drafts", collapsed: false, bookIds: [] }
  ];
}

describe("creation groups", () => {
  it("restores order and disclosure while guarding against invalid or duplicate memberships", () => {
    expect(parseCreationGroups("bad")).toEqual([]);
    expect(parseCreationGroups("{}")).toEqual([]);
    const [notes, drafts] = sampleGroups();
    const stored = JSON.stringify([
      null,
      { id: 1 },
      notes,
      notes,
      { ...drafts, bookIds: [42, "a", "b", "", "c", "c"] }
    ]);
    expect(parseCreationGroups(stored)).toEqual([
      notes,
      { ...drafts, bookIds: ["c"] }
    ]);
  });

  it("keeps empty groups above ungrouped books, preserves book order and ignores hidden items", () => {
    const groups = sampleGroups();
    const nodes = ["z", "b", "a", "new"].map((id) => ({ id, label: id }));
    expect(groupCreationNodes(groups, nodes)).toEqual([
      { group: groups[0], nodes: [nodes[1], nodes[2]] },
      { group: groups[1], nodes: [] },
      { group: null, nodes: [nodes[0], nodes[3]] }
    ]);
    expect(groups).toEqual(sampleGroups());
    expect(groupCreationNodes(groups.slice(1), nodes).at(-1)?.nodes).toEqual(
      nodes
    );
  });

  it("moves between groups and out of the last group without duplicating books", () => {
    const groups = sampleGroups();
    assignCreationBook(groups, "a", "drafts");
    assignCreationBook(groups, "a", "drafts");
    assignCreationBook(groups, "a", "stale");
    expect(groups.map((g) => g.bookIds)).toEqual([["b", "pinned"], ["a"]]);
    assignCreationBook(groups, "a", null);
    expect(groups.map((g) => g.bookIds)).toEqual([["b", "pinned"], []]);
  });
});
