import { describe, expect, it } from "vitest";
import {
  computeManualRevisionChanges,
  computeManualRevisionStats
} from "./manual-revision-diff";
import {
  parseManualRevisionMarkdown as parse,
  serializeManualRevisionMarkdown as serialize,
  rewriteManualRevisionBookId
} from "./manual-revision-markdown";

const literal =
  "\n\n<!-- dw:field=after -->\n\n### change:fake\n\n## 修改明细\n\n&amp; &#35; &lt;!-- dw:field=\r\n  \r";
const changes = computeManualRevisionChanges(
  "a\n\nunchanged\n\nb",
  "z\n\nunchanged\n\nc"
).map((c) => ({
  ...c,
  before: c.before + literal,
  after: literal + c.after,
  contextBefore: literal,
  contextAfter: literal,
  reason: literal
}));
const savedAt = "2026-12-15T12:00:00.000Z";
const record = {
  schemaVersion: 1,
  id: "mr_test",
  fileName: "manual-revisions/mr_test.md",
  workspace: "short",
  bookId: "book1",
  targetKey: "catalog:book1:book1:body",
  target: { workspace: "catalog", bookId: "book1", documentId: "book1:body" },
  documentTitle: "--\n---\n<!-- dw:field=",
  documentPath: ["# quoted", "yes", "null", "窗外"],
  title: "带冒号: 标题",
  startedAt: savedAt,
  savedAt,
  beforeSha256: "0".repeat(64),
  afterSha256: "a".repeat(64),
  stats: computeManualRevisionStats(changes),
  analysisLinks: [
    {
      sessionId: "abc",
      analyzedAt: savedAt,
      experienceFile: "manual-revisions/distilled-experience.md"
    }
  ],
  overallNote: literal,
  changes,
  fullTextAvailable: false
};

describe("manual revision Markdown", () => {
  it("round trips every field, including headings, CR, entities and marker collisions", () => {
    const markdown = serialize(record);
    expect(markdown).toBe(serialize(record));
    expect(markdown).toContain(
      "### change:chg_01 | kind=replace | lines=1->1 | included=true | noise=false | coarse=false"
    );
    expect(markdown.match(/<!-- dw:field=after -->/gu)).toHaveLength(
      changes.length
    );
    expect(parse(markdown)).toEqual(record);
    expect(parse(markdown.replaceAll("\n", "\r\n"))).toEqual(record);
  });
  it("changes only book identity on copy", () => {
    expect(
      parse(rewriteManualRevisionBookId(serialize(record), "new"))
    ).toEqual({
      ...record,
      bookId: "new",
      targetKey: "catalog:new:book1:body",
      target: { ...record.target, bookId: "new" }
    });
  });
  it("preserves empty notes and reasons, rejects a truncated field", () => {
    const empty = {
      ...record,
      overallNote: "",
      analysisLinks: [],
      changes: computeManualRevisionChanges("", "first")
    };
    const markdown = serialize(empty);
    expect(parse(markdown)).toEqual(empty);
    expect(() =>
      parse(markdown.replace("<!-- dw:field=reason -->", ""))
    ).toThrow();
    expect(() => parse("invalid")).toThrow();
  });
});
