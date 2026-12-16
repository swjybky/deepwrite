import { describe, it, expect } from "vitest";
import {
  MANUAL_REVISION_ANALYSIS_CHAR_BUDGET,
  type ManualRevisionRecord
} from "@deepwrite/contracts/renderer";
import {
  computeManualRevisionChanges,
  computeManualRevisionStats
} from "@deepwrite/shared";
import {
  buildDistillExperiencePrompt,
  serializeManualRevisionsForPrompt
} from "./manualRevisionPrompt";

function record(before = "old", after = "new"): ManualRevisionRecord {
  const changes = computeManualRevisionChanges(before, after);
  const savedAt = "2026-01-01T00:00:00Z";
  return {
    schemaVersion: 1,
    id: "mr_test",
    workspace: "short",
    bookId: "book",
    target: { workspace: "catalog", bookId: "book", documentId: "body" },
    targetKey: "catalog:book:body",
    documentTitle: "Chapter",
    documentPath: ["private", "source.md"],
    fileName: "manual-revisions/mr_test.md",
    title: "Review",
    overallNote: "Tone",
    startedAt: savedAt,
    savedAt,
    analysisLinks: [
      {
        experienceFile: "manual-revisions/distilled-experience.md",
        analyzedAt: savedAt
      }
    ],
    beforeSha256: "a".repeat(64),
    afterSha256: "b".repeat(64),
    beforeText: "private manuscript",
    afterText: "private revision",
    fullTextAvailable: true,
    changes,
    stats: computeManualRevisionStats(changes)
  };
}
describe("manual revision attachments", () => {
  it.each(["zh-CN", "en-US"] as const)(
    "only sends included edits without snapshots or storage metadata (%s)",
    (locale) => {
      const item = record();
      item.changes[0]!.reason = "Rhythm";
      item.changes.push({
        ...item.changes[0]!,
        id: "chg_02",
        before: "excluded",
        reason: "hidden",
        included: false
      });
      const excluded = record();
      excluded.changes[0]!.included = false;
      const result = serializeManualRevisionsForPrompt(
        [item, { ...excluded, id: "mr_skip", title: "Skip" }],
        locale
      );
      expect(result).toMatchObject({
        recordIds: ["mr_test"],
        includedChangeCount: 1,
        truncated: false,
        mediaType: "text/plain; source=manual-revision"
      });
      for (const word of ["Review", "Tone", "Chapter", "Rhythm", "old", "new"])
        expect(result.content).toContain(word);
      const prompt = buildDistillExperiencePrompt(1, 1, locale);
      expect(prompt).toContain(
        locale === "zh-CN" ? "增量更新" : "incremental update"
      );
      expect(prompt).toContain(
        locale === "zh-CN" ? "AI 观察推断" : "AI inferences"
      );
      expect(prompt + result.attachmentName + result.content).not.toMatch(
        /manual-revisions|distilled-experience|mr_.*\.md|\.deepwrite|private|source\.md|hidden|excluded|Skip/u
      );
    }
  );
  it("hides storage references copied into notes and change text", () => {
    const item = record(
      "mr_test.md",
      "manual-revisions/distilled-experience.md"
    );
    item.overallNote = ".deepwrite\\manual-revisions\\active.json";
    const { content } = serializeManualRevisionsForPrompt([item], "en-US");
    expect(content).not.toMatch(
      /manual-revisions|distilled-experience|mr_test|\.deepwrite|active\.json/u
    );
  });
  it("truncates both sides within the budget without splitting emoji", () => {
    const result = serializeManualRevisionsForPrompt(
      [record("🌊".repeat(30001), "🌳".repeat(30001))],
      "en-US"
    );
    expect(result.truncated).toBe(true);
    expect(result.content.length).toBeLessThanOrEqual(
      MANUAL_REVISION_ANALYSIS_CHAR_BUDGET
    );
    expect(result.content).toMatch(/🌊.*\nAfter: 🌳/u);
    expect(result.content).toContain("Truncated");
    expect(result.content).not.toMatch(/[\uD800-\uDFFF]/u);
  });
  it("counts only records represented in a clipped attachment", () => {
    const result = serializeManualRevisionsForPrompt(
      [record("a", "b".repeat(70000)), { ...record(), id: "mr_next" }],
      "zh-CN"
    );
    expect(result.recordIds).toEqual(["mr_test"]);
    expect(result.content).toContain("共选中 2");
    expect(result.includedChangeCount).toBe(1);
  });
});
