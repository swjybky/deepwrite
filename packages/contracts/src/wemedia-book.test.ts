import { describe, it, expect } from "vitest";
import {
  BookSchema,
  CurrentBookProjectManifestSchema,
  WeMediaStagesSchema,
  DEFAULT_WEMEDIA_STAGES,
  WeMediaBookSchema,
  MutateWeMediaStagesInputSchema,
  WeMediaWorkspaceSnapshotSchema,
  WeMediaStageDeletionProposalSchema,
  WeMediaBookTemplateDraftSchema,
  CommandEnvelopeSchema,
  createEnvelope
} from "./index";
const now = "2026-12-15T00:00:00.000Z";
const bindings = {
  linkedMaterialIdsByKind: {
    character: [],
    gimmick: [],
    plot: [],
    draft: [],
    other: []
  },
  linkedSkillIdsByKind: { general: [], plot: [], style: [], other: [] }
};
const stages = DEFAULT_WEMEDIA_STAGES;
const book = {
  id: "book-1",
  title: "专栏",
  genre: "行业分析",
  bookType: "wemedia",
  status: "editing",
  ...bindings,
  createdAt: now,
  updatedAt: now,
  stages,
  documents: stages.map(({ id, title }) => ({
    id,
    title,
    content: "",
    createdAt: now,
    updatedAt: now
  }))
};
const manifest = {
  ...book,
  schemaVersion: 4,
  kind: "deepwrite.book",
  revision: 0,
  documents: book.documents.map(({ content: _content, ...doc }) => ({
    ...doc,
    path: "stages/" + doc.id + ".md"
  }))
};
const extra = {
  id: "stage_1",
  title: "Review",
  description: "检查",
  role: "custom",
  builtin: false,
  enabled: true
};
describe("WeMedia contracts", () => {
  it("keeps all defaults enabled and validates catalog, template and command envelopes", () => {
    expect(
      WeMediaBookSchema.parse(book).stages.map((s) => [
        s.id,
        s.enabled,
        s.builtin
      ])
    ).toEqual([
      ["topic", true, true],
      ["outline", true, true],
      ["body", true, true]
    ]);
    expect(BookSchema.parse(book)).toEqual(book);
    expect(CurrentBookProjectManifestSchema.parse(manifest)).toEqual(manifest);
    expect(
      WeMediaBookTemplateDraftSchema.parse({
        name: "模板",
        workspaceType: "wemedia",
        genre: book.genre,
        stages,
        ...bindings
      }).stages
    ).toEqual(stages);
    expect(
      CommandEnvelopeSchema.parse(
        createEnvelope(
          "catalog.createWeMediaBook",
          { title: book.title, genre: book.genre },
          { id: "cmd_1", correlationId: "cmd_1" }
        )
      ).type
    ).toBe("catalog.createWeMediaBook");
    expect(BookSchema.safeParse({ ...book, genre: "科幻" }).success).toBe(
      false
    );
  });
  it.each(stages)("protects $id even with enough custom stages", (s) => {
    expect(
      WeMediaStagesSchema.safeParse([...stages.filter((v) => v !== s), extra])
        .success
    ).toBe(false);
    expect(
      MutateWeMediaStagesInputSchema.safeParse({
        bookId: book.id,
        mutation: { action: "delete", stageId: s.id }
      }).success
    ).toBe(false);
    expect(
      WeMediaStageDeletionProposalSchema.safeParse({
        kind: "wemedia-stage-deletion",
        stageId: s.id,
        title: s.title,
        deletedText: "",
        baseRevision: "v1:0:00000000"
      }).success
    ).toBe(false);
    expect(
      WeMediaStagesSchema.safeParse(
        stages.map((v) => (v === s ? { ...s, enabled: false } : v))
      ).success
    ).toBe(s.id !== "body");
  });
  it("checks identifiers, roles, normalized names, limits and descriptions", () => {
    const custom = Array.from({ length: 13 }, (_, i) => ({
      ...extra,
      id: "stage_" + i,
      title: String(i)
    }));
    expect(WeMediaStagesSchema.parse([...stages, ...custom])).toHaveLength(16);
    for (const invalid of [
      [...custom, extra],
      [extra, { ...extra, id: "stage_2", title: " review " }],
      [extra, { ...extra, title: "new" }],
      [{ ...extra, builtin: true }],
      [{ ...extra, role: "topic" }],
      [{ ...extra, id: "stage_../a" }],
      [{ ...extra, title: "x".repeat(61) }],
      [{ ...extra, description: " " }],
      [{ ...extra, description: "x".repeat(2001) }]
    ])
      expect(
        WeMediaStagesSchema.safeParse([...stages, ...invalid]).success
      ).toBe(false);
    expect(
      MutateWeMediaStagesInputSchema.safeParse({
        bookId: book.id,
        mutation: { action: "toggle", stageId: "body", enabled: false }
      }).success
    ).toBe(false);
  });
  it("requires exact document parity and portable paths", () => {
    const docs = manifest.documents;
    for (const documents of [
      docs.slice(1),
      [...docs, docs[0]],
      [docs[1], docs[1], docs[2]],
      ...[
        { title: "other" },
        { path: "../bad.md" },
        { path: docs[1]!.path },
        { path: "stages/topic.txt" },
        { id: "orphan" }
      ].map((p) => [{ ...docs[0], ...p }, ...docs.slice(1)])
    ])
      expect(
        CurrentBookProjectManifestSchema.safeParse({ ...manifest, documents })
          .success
      ).toBe(false);
    expect(
      BookSchema.safeParse({ ...book, documents: book.documents.slice(1) })
        .success
    ).toBe(false);
  });
  it("only exposes enabled stages and existing local image references", () => {
    const snapshot = {
      id: book.id,
      title: book.title,
      genre: book.genre,
      agentsMd: "",
      activeStageId: "body",
      existingImagePaths: ["images/photo.png"],
      stages: [{ ...stages[2], revision: "v1:0:00000000", characterCount: 0 }]
    };
    expect(WeMediaWorkspaceSnapshotSchema.parse(snapshot)).toEqual(snapshot);
    for (const patch of [
      { activeStageId: "topic" },
      { existingImagePaths: ["../bad.png"] },
      { stages: [{ ...snapshot.stages[0], enabled: false }] }
    ])
      expect(
        WeMediaWorkspaceSnapshotSchema.safeParse({ ...snapshot, ...patch })
          .success
      ).toBe(false);
  });
});
