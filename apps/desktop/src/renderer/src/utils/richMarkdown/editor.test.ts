import { describe, expect, it, vi } from "vitest";
import { EditorState, type Transaction } from "prosemirror-state";
import { RichMarkdownSource } from "./source";
import { fitsMarkdownLength } from "./editor";

function edit(content: string, change: (state: EditorState) => Transaction) {
  const source = new RichMarkdownSource(content, false);
  const state = EditorState.create({ doc: source.document });
  const transaction = change(state);
  source.track(transaction);
  return { source, transaction };
}

describe("rich Markdown length limit", () => {
  it("accepts ordinary typing well below the limit without serializing the document", () => {
    const { source, transaction } = edit(
      "第一章正文内容。".repeat(200),
      (state) => state.tr.insertText("新", 1)
    );
    const serialize = vi.spyOn(source, "serialize");
    expect(fitsMarkdownLength(source, transaction, 100_000)).toBe(true);
    expect(serialize).not.toHaveBeenCalled();
  });

  it("rejects pasted brackets when their Markdown escapes exceed the limit", () => {
    const { source, transaction } = edit("a", (state) =>
      state.tr.insertText("[".repeat(100), 2)
    );
    expect(source.serialize(transaction.doc)).toHaveLength(201);
    expect(fitsMarkdownLength(source, transaction, 150)).toBe(false);
    expect(fitsMarkdownLength(source, transaction, 201)).toBe(true);
  });

  it.each<readonly [string, string, (state: EditorState) => Transaction]>([
    [
      "preserved whitespace",
      "\n\na\n\n",
      (state) => state.tr.insertText("b", 2)
    ],
    [
      "cross-paragraph replacement",
      "one\n\ntwo",
      (state) => state.tr.insertText("*", 2, 7)
    ],
    [
      "formatting across paragraphs",
      "one\n\ntwo",
      (state) => state.tr.addMark(1, 9, state.schema.marks.strong!.create())
    ],
    [
      "shortening an oversized document",
      "a".repeat(200),
      (state) => state.tr.delete(1, 21)
    ]
  ])(
    "enforces the exact serialized limit for %s",
    (_label, content, change) => {
      const { source, transaction } = edit(content, change);
      const length = source.serialize(transaction.doc).length;
      expect(fitsMarkdownLength(source, transaction, length - 1)).toBe(false);
      expect(fitsMarkdownLength(source, transaction, length)).toBe(true);
    }
  );
});
