import { describe, expect, it } from "vitest";
import {
  computeManualRevisionChanges,
  computeManualRevisionStats
} from "@deepwrite/shared";
import {
  ManualRevisionRecordSchema,
  ManualRevisionChangeSchema,
  ManualRevisionInputs,
  ManualRevisionRecordIdSchema,
  isSupportedManualRevisionTarget,
  manualRevisionTargetKey,
  MANUAL_REVISION_WORKSPACES
} from "./manual-revisions";
import { CommandEnvelopeSchema, SystemEventEnvelopeSchema } from "./system";
import { createEnvelope } from "./envelope";
import {
  getBuiltinRefineManuscriptSkillInstructions,
  getBuiltinRefineManuscriptSkillMeta,
  BUILTIN_REFINE_MANUSCRIPT_SKILL_ID
} from "./builtin-workspace-skills";
import { EditorToolbarSettingsSchema } from "./editor-toolbar";

const book = { workspace: "short", bookId: "book-one" } as const;
const target = {
  workspace: "catalog",
  bookId: book.bookId,
  documentId: "draft-section:1:body"
} as const;
const doc = { workspace: book.workspace, target };
const changes = computeManualRevisionChanges("old", "new");
const save = {
  ...doc,
  changes,
  beforeText: "old",
  afterText: "new",
  title: "修改",
  overallNote: "",
  documentTitle: "第一章",
  documentPath: ["第一章"]
};
const recordId = "mr_test";
const savedAt = "2026-12-15T12:00:00.000Z";
const stats = computeManualRevisionStats(changes);
const record = {
  ...book,
  id: recordId,
  fileName: "manual-revisions/mr_test.md",
  targetKey: manualRevisionTargetKey(target),
  target,
  title: save.title,
  overallNote: "",
  documentTitle: save.documentTitle,
  documentPath: save.documentPath,
  startedAt: savedAt,
  savedAt,
  stats,
  analysisLinks: [],
  schemaVersion: 1,
  beforeSha256: "a".repeat(64),
  afterSha256: "b".repeat(64),
  changes,
  fullTextAvailable: false
};

describe("manual revisions contracts", () => {
  it("validates record identity, counts and text invariants", () => {
    expect(ManualRevisionRecordSchema.parse(record)).toEqual(record);
    for (const patch of [
      { changes: [] },
      { stats: { ...stats, changeCount: 2 } },
      { stats: { ...stats, includedCount: 0 } },
      { bookId: "other" },
      { title: " " },
      { overallNote: "x".repeat(2001) }
    ])
      expect(
        ManualRevisionRecordSchema.safeParse({ ...record, ...patch }).success
      ).toBe(false);
    for (const patch of [
      { kind: "delete", afterStart: 0 },
      { kind: "insert", beforeStart: 0 },
      { reason: "x".repeat(1001) },
      { contextBefore: "x".repeat(241) }
    ])
      expect(
        ManualRevisionChangeSchema.safeParse({ ...changes[0], ...patch })
          .success
      ).toBe(false);
    expect(
      ManualRevisionRecordIdSchema.safeParse("mr_../../oops").success
    ).toBe(false);
    expect(
      ManualRevisionInputs.save.safeParse({ ...save, changes: [] }).success
    ).toBe(false);
  });
  it("registers all commands and the experience proposal in the system envelope", () => {
    const byId = { ...book, recordId };
    const inputs = {
      getActive: doc,
      start: { ...doc, baselineText: "old", documentTitle: "正文" },
      discard: doc,
      save,
      list: book,
      read: byId,
      updateMeta: {
        ...byId,
        changesPatch: [{ id: "chg_01", included: false }]
      },
      delete: byId,
      clear: { ...book, clearAllRecords: true, clearExperience: true },
      pickShareFiles: {},
      readExperience: book,
      writeExperience: { ...book, content: "experience" },
      summarizeBooks: { books: [book] },
      exportRecords: { ...book, sourceTitle: "书", recordIds: [recordId] },
      importRecords: {
        ...book,
        sourceTitle: "书",
        source: { kind: "texts", texts: ["text"] }
      }
    };
    for (const [name, payload] of Object.entries(inputs)) {
      const env = createEnvelope("manualRevisions." + name, payload, {
        id: name
      });
      expect(CommandEnvelopeSchema.parse(env)).toEqual(env);
    }
    const env = createEnvelope(
      "manual_revisions.experience_proposal",
      {
        ...book,
        sessionId: "s",
        runId: "r",
        toolCallId: "tc",
        title: "title",
        summary: "text",
        baseContent: "",
        proposedContent: "proposal",
        sourceRecordIds: [recordId],
        autoApprove: false
      },
      { id: "evt" }
    );
    expect(SystemEventEnvelopeSchema.parse(env)).toEqual(env);
  });
  it("restricts workspaces and non-manuscript targets", () => {
    for (const workspace of MANUAL_REVISION_WORKSPACES)
      expect(
        ManualRevisionInputs.list.safeParse({ ...book, workspace }).success
      ).toBe(true);
    expect(
      ManualRevisionInputs.start.safeParse({
        ...doc,
        workspace: "long",
        baselineText: "",
        documentTitle: "文档"
      }).success
    ).toBe(false);
    expect(
      isSupportedManualRevisionTarget({
        workspace: "mystery",
        bookId: "mys_one",
        targetKey: "agents_md",
        target: { kind: "agents_md" }
      })
    ).toBe(false);
    for (const documentId of [
      "reference-card:ref",
      "academic-card:ref",
      "draft-section:1:character-state",
      "AGENTS.md",
      "manual-revisions/distilled-experience.md"
    ]) {
      expect(
        ManualRevisionInputs.getActive.safeParse({
          ...doc,
          target: { ...target, documentId }
        }).success
      ).toBe(false);
    }
    expect(
      manualRevisionTargetKey({
        workspace: "long",
        bookId: "longbook_one",
        fileId: "file_a"
      })
    ).toBe("long:longbook_one:file_a");
  });
  it("defaults the toolbar and keeps both skill titles searchable", () => {
    expect(
      EditorToolbarSettingsSchema.parse({ visibility: { versions: false } })
        .visibility
    ).toMatchObject({ versions: false, manualEdit: true });
    const zh = getBuiltinRefineManuscriptSkillMeta("zh-CN"),
      en = getBuiltinRefineManuscriptSkillMeta("en-US");
    expect(zh.aliases).toEqual([
      zh.title,
      en.title,
      BUILTIN_REFINE_MANUSCRIPT_SKILL_ID
    ]);
    expect(en.aliases).toEqual(zh.aliases);
    expect(en.builtinBadge).toBe("Built-in");
    expect(zh.builtinBadge).toBe("内置");

    const zhPrompt = getBuiltinRefineManuscriptSkillInstructions("zh-CN");
    expect(zhPrompt).toContain("正文");
    expect(zhPrompt).toContain("严禁调用 ask_user_question");
    expect(zhPrompt).toContain("直接在对话回复中简短询问");

    const enPrompt = getBuiltinRefineManuscriptSkillInstructions("en-US");
    expect(enPrompt).toContain("manuscript/draft stage");
    expect(enPrompt).toContain("never call ask_user_question");
    expect(enPrompt).toContain("plain-text reply");
  });
});
