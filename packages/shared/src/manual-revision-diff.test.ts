import { describe, expect, it } from "vitest";
import {
  computeManualRevisionChanges as diff,
  computeInlineCharDiff,
  computeManualRevisionStats,
  computeRevisedParagraphIndices
} from "./manual-revision-diff";

describe("manual revision diff", () => {
  it("aligns logical paragraphs and preserves original line numbers", () => {
    const before = "\r\nopening\rline\r\n \r\nbefore\n\nnext\n\ntail";
    const after = "opening\nline\n\nafter\n\nmore\n\nnext\n\ntail";
    const edits = diff(before, after);
    expect(edits).toMatchObject([
      {
        kind: "replace",
        before: "before",
        after: "after\n\nmore",
        beforeStart: 5,
        afterStart: 4,
        contextBefore: "opening\nline",
        contextAfter: "next\n\ntail",
        included: true,
        coarse: false
      }
    ]);
    expect(computeRevisedParagraphIndices(before, after)).toEqual([1, 2]);
    expect(diff(before, before.replace(/\r\n?/gu, "\n"))).toEqual([]);
    expect(diff("a\n\nb", "a\n\nb")).toEqual([]);
  });
  it("keeps insertion and deletion anchors separate and excludes changed neighbors", () => {
    const before = "one\n\ntwo\n\nthree",
      after = "two\n\nnew\n\nthree";
    const edits = diff(before, after);
    expect(edits).toMatchObject([
      {
        kind: "delete",
        afterStart: 0,
        contextAfter: "two",
        before: "one",
        after: ""
      },
      {
        kind: "insert",
        beforeStart: 0,
        contextBefore: "two",
        before: "",
        after: "new"
      }
    ]);
    expect(
      computeManualRevisionStats([{ ...edits[0]!, included: false }, edits[1]!])
    ).toEqual({
      changeCount: 2,
      includedCount: 1,
      addedChars: 3,
      deletedChars: 3
    });
    expect(computeRevisedParagraphIndices(before, after)).toEqual([1]);
    expect(computeRevisedParagraphIndices("abc", "")).toEqual([]);
  });
  it("clips context toward the edit", () => {
    const text = (word: string) =>
      ["a".repeat(260), "left", word, "right", "b".repeat(260)].join("\n\n");
    expect(diff(text("old"), text("new"))[0]).toMatchObject({
      contextBefore: "…" + "a".repeat(233) + "\n\nleft",
      contextAfter: "right\n\n" + "b".repeat(232) + "…"
    });
  });
  it("flags punctuation and small corrections while retaining default inclusion", () => {
    for (const [oldText, newText, noise] of [
      ["屋外， 雨落。", "屋外,雨落!", true],
      ["abcdefghijkl", "ABcdefghijkl", true],
      ["abcdefghijkl", "abcdfghikl", true],
      ["abcdefghijkl", "ABCdefghijkl", false],
      ["abc", "abd", false],
      ["😂", "😅", false]
    ] as const)
      expect(diff(oldText, newText)[0]).toMatchObject({
        possibleNoise: noise,
        included: true
      });
  });
  it("groups Unicode character runs and bounds inline and paragraph work", () => {
    expect(computeInlineCharDiff("a🎵bc", "a🌱bc")).toEqual([
      { type: "context", text: "a" },
      { type: "deletion", text: "🎵" },
      { type: "addition", text: "🌱" },
      { type: "context", text: "bc" }
    ]);
    expect(computeInlineCharDiff("x".repeat(2000), "y")).toEqual([]);
    const text = (prefix: string) =>
      [
        "start",
        ...Array.from({ length: 1100 }, (_, i) => prefix + i),
        "end"
      ].join("\n\n");
    expect(diff(text("a"), text("b"))).toMatchObject([
      {
        kind: "coarse",
        coarse: true,
        beforeStart: 3,
        afterStart: 3,
        contextBefore: "start",
        contextAfter: "end"
      }
    ]);
  });
});
