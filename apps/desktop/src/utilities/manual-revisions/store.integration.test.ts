import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  unlink,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MANUAL_REVISION_EXPERIENCE_PATH,
  MANUAL_REVISION_MAX_RECORDS_PER_BOOK,
  manualRevisionTargetKey,
  safeSyncFile
} from "@deepwrite/contracts";
import {
  computeManualRevisionChanges,
  serializeManualRevisionMarkdown
} from "@deepwrite/shared";
import { sha256Hex } from "@deepwrite/shared/node";
import {
  collectProjectFiles,
  countLocalBackupProjects
} from "../../extras/cloud-backup/catalog-reader";
import { collectSafeProjectFiles } from "../local-backup/inventory";
import { copyManualRevisions } from "./copy";
import { ManualRevisionStore } from "./store";

const book = { workspace: "short", bookId: "book_one" } as const;
const target = {
  workspace: "catalog",
  bookId: book.bookId,
  documentId: "draft-section:abc:body"
} as const;
const doc = { workspace: book.workspace, target };
const beforeText = "first\n\nold\n\nlast",
  afterText = "first\n\nnew\n\nlast";
const start = { ...doc, documentTitle: "chapter", baselineText: beforeText };
const save = {
  ...doc,
  documentTitle: "chapter",
  documentPath: ["book", "chapter"],
  title: "review",
  overallNote: "note",
  beforeText,
  afterText,
  changes: computeManualRevisionChanges(beforeText, afterText)
};
let root: string, local: string, formal: string, store: ManualRevisionStore;

beforeEach(async () => {
  // The store works on real paths; Windows CI hands out an 8.3 short temp path,
  // which would never match the paths the store passes to an injected rename.
  root = await realpath(await mkdtemp(join(tmpdir(), "dw-revisions-")));
  local = join(root, ".deepwrite", "manual-revisions");
  formal = join(root, "manual-revisions");
  store = new ManualRevisionStore(async (ref) => {
    expect(ref).toEqual({
      projectType: book.workspace,
      projectId: book.bookId
    });
    return root;
  });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("manual revision files", () => {
  it("serializes concurrent baselines, resumes after restart, resets and discards idempotently", async () => {
    expect(await store.getActive(doc)).toEqual({
      current: null,
      otherActiveInBook: []
    });
    const second = {
      ...start,
      target: { ...target, documentId: "stage:plot" }
    };
    const [first, other] = await Promise.all([
      store.start(start),
      store.start(second)
    ]);
    expect(first.baselineSha256).toBe(sha256Hex(beforeText));
    expect(await store.start({ ...start, baselineText: "ignored" })).toEqual(
      first
    );
    const resumed = new ManualRevisionStore(async () => root);
    expect(await resumed.getActive(doc)).toEqual({
      current: first,
      otherActiveInBook: [
        {
          target: second.target,
          targetKey: other.targetKey,
          documentTitle: second.documentTitle,
          startedAt: other.startedAt
        }
      ]
    });
    const reset = await resumed.start({
      ...start,
      resetBaseline: true,
      baselineText: "reanchor"
    });
    expect(reset.baselineText).toBe("reanchor");
    expect(await resumed.discard(doc)).toEqual({ discarded: true });
    expect(await resumed.discard(doc)).toEqual({ discarded: false });
    expect((await resumed.getActive(second)).current).toEqual(other);
  });
  it("saves the baseline, patches metadata and keeps full text local", async () => {
    const active = await store.start(start);
    const saved = await store.save(save);
    expect(saved.id).toMatch(/^mr_\d{8}T\d{6}_[a-f0-9]+$/u);
    expect(saved.startedAt).toBe(active.startedAt);
    expect((await store.getActive(doc)).current).toBeNull();
    expect(await store.list({ ...book, targetKey: active.targetKey })).toEqual([
      saved
    ]);
    expect(await store.list({ ...book, targetKey: "other" })).toEqual([]);
    const input = { ...book, recordId: saved.id };
    const compact = await store.read(input);
    expect(compact.fullTextAvailable).toBe(true);
    expect(compact.beforeText).toBeUndefined();
    expect(await store.read({ ...input, includeFullText: true })).toMatchObject(
      {
        beforeText,
        afterText,
        changes: save.changes,
        afterSha256: sha256Hex(afterText)
      }
    );
    const appendAnalysisLink = {
      experienceFile: MANUAL_REVISION_EXPERIENCE_PATH,
      sessionId: "session",
      analyzedAt: saved.savedAt
    } as const;
    const patch = {
      ...input,
      title: "revised",
      overallNote: "new note",
      changesPatch: [
        { id: save.changes[0]!.id, included: false, reason: "reason" }
      ],
      appendAnalysisLink
    };
    const updated = await store.updateMeta(patch);
    expect(updated).toMatchObject({
      title: patch.title,
      overallNote: patch.overallNote,
      analysisLinks: [appendAnalysisLink],
      stats: { includedCount: 0 }
    });
    expect(await store.updateMeta(patch)).toEqual(updated);
    expect(await store.list(book)).toEqual([updated]);
    const path = join(local, "snapshots", saved.id + ".json.gz");
    await unlink(path);
    const synced = await store.read({ ...input, includeFullText: true });
    expect(synced).toMatchObject({
      fullTextAvailable: false,
      changes: patch.changesPatch
    });
    expect(synced.beforeText).toBeUndefined();
    expect(synced.afterText).toBeUndefined();
    expect(await store.delete(input)).toEqual({ deleted: true });
    expect(await store.delete(input)).toEqual({ deleted: false });
    expect(await store.list(book)).toEqual([]);
  });
  it("rebuilds a corrupt cache and detects external arrivals, updates and removals", async () => {
    const saved = await store.save(save);
    const record = await store.read({ ...book, recordId: saved.id });
    const other = {
      ...record,
      id: "mr_synced",
      savedAt: "2099-01-01T00:00:00.000Z",
      title: "remote"
    };
    const path = join(formal, other.id + ".md");
    await writeFile(path, serializeManualRevisionMarkdown(other));
    expect((await store.list(book)).map((r) => r.id)).toEqual([
      other.id,
      saved.id
    ]);
    await writeFile(
      path,
      serializeManualRevisionMarkdown({ ...other, title: "changed externally" })
    );
    expect((await store.list(book))[0]?.title).toBe("changed externally");
    await writeFile(join(local, "index-cache.json"), "{bad cache");
    expect(await store.list(book)).toHaveLength(2);
    await unlink(path);
    expect(await store.list(book)).toEqual([saved]);
    await store.delete({ ...book, recordId: saved.id });
    expect(await readdir(join(local, "snapshots"))).toEqual([]);
  });
  it("keeps formal records and experience in backups and sync, excluding local state", async () => {
    const registrations = [
      { kind: "book" as const, id: book.bookId, projectDirectory: root }
    ];
    await store.start(start);
    expect(await countLocalBackupProjects(registrations)).toBe(0);
    expect(await store.readExperience(book)).toMatchObject({
      exists: false,
      content: ""
    });
    const saved = await store.save(save);
    const content = "# 单书经验\n\n短句。\n";
    const experience = await store.writeExperience({ ...book, content });
    expect(experience).toMatchObject({
      exists: true,
      content,
      fileName: MANUAL_REVISION_EXPERIENCE_PATH,
      updatedAt: expect.any(String)
    });
    expect(await store.readExperience(book)).toEqual(experience);
    // A proposal based on an older version must not replace newer content.
    const newer = await store.writeExperience({
      ...book,
      content: "# 作者新写\n",
      expectedUpdatedAt: experience.updatedAt!
    });
    expect(newer.updatedAt).not.toBe(experience.updatedAt);
    for (const expectedUpdatedAt of [experience.updatedAt!, null])
      await expect(
        store.writeExperience({ ...book, content: "旧提案", expectedUpdatedAt })
      ).rejects.toMatchObject({ code: "manual_revisions.experience_conflict" });
    expect(await store.readExperience(book)).toEqual(newer);
    await store.writeExperience({ ...book, content });
    expect(await store.list(book)).toEqual([saved]);
    expect(safeSyncFile("manual-revisions/mr_20261215T120000_ab12cd.md")).toBe(
      true
    );
    expect(safeSyncFile(MANUAL_REVISION_EXPERIENCE_PATH)).toBe(true);
    expect(safeSyncFile(".deepwrite/manual-revisions/active.json")).toBe(false);
    expect(await countLocalBackupProjects(registrations)).toBe(1);
    const expected = [MANUAL_REVISION_EXPERIENCE_PATH, saved.fileName].sort();
    expect(
      (await collectProjectFiles(root)).map((f) => f.relativePath).sort()
    ).toEqual(expected);
    expect(
      (await collectSafeProjectFiles(root, new Set())).files
        .map((f) => f.relativePath)
        .sort()
    ).toEqual(expected);
  });
  it("duplicates only formal assets and replaces the book identity without editing user text", async () => {
    const saved = await store.save({ ...save, overallNote: book.bookId });
    await store.writeExperience({ ...book, content: "experience" });
    const copy = join(root, "copy");
    await mkdir(copy);
    await writeFile(join(formal, "mr_foo!.md"), "ignore");
    if (process.platform !== "win32")
      await symlink(join(root, saved.fileName), join(formal, "mr_link.md"));
    const bookId = "book_copy";
    await copyManualRevisions(root, copy, bookId);
    expect(await readdir(copy)).toEqual(["manual-revisions"]);
    expect((await readdir(join(copy, "manual-revisions"))).sort()).toEqual([
      "distilled-experience.md",
      saved.id + ".md"
    ]);
    const duplicate = new ManualRevisionStore(async () => copy);
    expect(
      await duplicate.read({
        ...book,
        bookId,
        recordId: saved.id,
        includeFullText: true
      })
    ).toMatchObject({
      bookId,
      target: { ...target, bookId },
      targetKey: manualRevisionTargetKey({ ...target, bookId }),
      overallNote: book.bookId,
      fullTextAvailable: false
    });
    expect((await duplicate.readExperience({ ...book, bookId })).content).toBe(
      "experience"
    );
  });
  it("rejects non-manuscript targets and path traversal", async () => {
    for (const documentId of [
      "draft-section:abc:character-state",
      "reference-card:abc",
      "academic-card:abc"
    ]) {
      await expect(
        store.start({ ...start, target: { ...target, documentId } })
      ).rejects.toMatchObject({ code: "MANUAL_REVISION_UNSUPPORTED_TARGET" });
    }
    await expect(
      store.read({ ...book, recordId: "mr_../../evil" })
    ).rejects.toThrow();
    await expect(store.save({ ...save, changes: [] })).rejects.toThrow();
    expect(await readdir(root)).toEqual([]);
  });
  it.skipIf(process.platform === "win32")(
    "rejects linked project, formal files and internal directories",
    async () => {
      const outside = join(root, "outside");
      await mkdir(outside);
      await symlink(outside, formal);
      await expect(
        store.writeExperience({ ...book, content: "unsafe" })
      ).rejects.toThrow();
      await expect(
        new ManualRevisionStore(async () => formal).list(book)
      ).rejects.toThrow();
      await unlink(formal);
      await mkdir(formal);
      const victim = join(outside, "victim");
      await writeFile(victim, "private");
      await symlink(victim, join(root, MANUAL_REVISION_EXPERIENCE_PATH));
      await expect(store.readExperience(book)).rejects.toThrow();
      await expect(
        store.writeExperience({ ...book, content: "unsafe" })
      ).rejects.toThrow();
      await symlink(outside, join(root, ".deepwrite"));
      await expect(store.start(start)).rejects.toThrow();
      expect(await readFile(victim, "utf8")).toBe("private");
      expect(await readdir(outside)).toEqual(["victim"]);
    }
  );
  it("enforces the limit after sync and serializes concurrent final saves", async () => {
    const saved = await store.save(save);
    const text = await readFile(join(root, saved.fileName), "utf8");
    for (let i = 2; i < MANUAL_REVISION_MAX_RECORDS_PER_BOOK; i++) {
      const id = "mr_synced_" + i;
      await writeFile(join(formal, id + ".md"), text.replace(saved.id, id));
    }
    const settled = await Promise.allSettled([
      store.save(save),
      store.save(save)
    ]);
    expect(
      settled.filter((result) => result.status === "fulfilled")
    ).toHaveLength(1);
    expect(
      settled.find((result) => result.status === "rejected")
    ).toMatchObject({ reason: { code: "manual_revisions.limit_reached" } });
    expect(await store.list(book)).toHaveLength(
      MANUAL_REVISION_MAX_RECORDS_PER_BOOK
    );
  });

  it("clears selected or all records and experience and rebuilds index-cache.json", async () => {
    const first = await store.save({ ...save, title: "一" });
    const second = await store.save({ ...save, title: "二" });
    await store.writeExperience({ ...book, content: "经验正文" });

    expect(await store.clear({ ...book, recordIds: [first.id] })).toEqual({
      deletedRecordIds: [first.id],
      deletedRecords: 1,
      clearedExperience: false
    });
    expect((await store.list(book)).map((r) => r.id)).toEqual([second.id]);
    expect(
      Object.keys(
        JSON.parse(await readFile(join(local, "index-cache.json"), "utf8"))
      )
    ).toEqual([second.id]);

    expect(
      await store.clear({
        ...book,
        clearAllRecords: true,
        clearExperience: true
      })
    ).toEqual({
      deletedRecordIds: [second.id],
      deletedRecords: 1,
      clearedExperience: true
    });
    expect(await store.list(book)).toEqual([]);
    expect(await store.readExperience(book)).toMatchObject({
      exists: false,
      content: ""
    });
    expect(
      JSON.parse(await readFile(join(local, "index-cache.json"), "utf8"))
    ).toEqual({});
  });

  it("replaces existing records when importRecords is called with replace=true", async () => {
    const oldOne = await store.save({ ...save, title: "旧记录" });
    const exported = await store.exportRecords({
      ...book,
      sourceTitle: "来源",
      recordIds: [oldOne.id]
    });
    const replacedText = exported.records[0]!.text.replaceAll(
      oldOne.id,
      "mr_replaced_0001"
    ).replace("旧记录", "新记录");

    expect(
      await store.importRecords({
        ...book,
        sourceTitle: "外部导入",
        replace: true,
        source: { kind: "texts", texts: [replacedText] }
      })
    ).toEqual({ added: 1, skipped: 0, invalid: 0 });
    expect((await store.list(book)).map((r) => r.id)).toEqual([
      "mr_replaced_0001"
    ]);
    expect(
      Object.keys(
        JSON.parse(await readFile(join(local, "index-cache.json"), "utf8"))
      )
    ).toEqual(["mr_replaced_0001"]);
  });

  it("aborts replace import when all, some, or zero records are valid and preserves existing history and snapshots", async () => {
    const original = await store.save({ ...save, title: "原始记录" });
    const exported = await store.exportRecords({
      ...book,
      sourceTitle: "来源",
      recordIds: [original.id]
    });
    const validNew = exported.records[0]!.text.replaceAll(
      original.id,
      "mr_valid_replacement_1"
    ).replace("原始记录", "新有效记录");

    // All corrupted
    await expect(
      store.importRecords({
        ...book,
        sourceTitle: "损坏文件",
        replace: true,
        source: { kind: "texts", texts: ["完全损坏的内容", "另一条损坏"] }
      })
    ).rejects.toMatchObject({ code: "manual_revisions.replace_invalid" });

    // Partially corrupted (one valid, one broken)
    await expect(
      store.importRecords({
        ...book,
        sourceTitle: "部分损坏",
        replace: true,
        source: { kind: "texts", texts: [validNew, "部分损坏记录"] }
      })
    ).rejects.toMatchObject({ code: "manual_revisions.replace_invalid" });

    // Empty source
    await expect(
      store.importRecords({
        ...book,
        sourceTitle: "空文件",
        replace: true,
        source: { kind: "texts", texts: [] }
      })
    ).rejects.toMatchObject({ code: "manual_revisions.replace_empty" });

    // Original record AND full-text snapshot must remain untouched
    expect((await store.list(book)).map((r) => r.id)).toEqual([original.id]);
    const restored = await store.read({
      ...book,
      recordId: original.id,
      includeFullText: true
    });
    expect(restored.fullTextAvailable).toBe(true);
    expect(restored.beforeText).toBe(beforeText);
    expect(restored.afterText).toBe(afterText);
  });

  it("validates total capacity across multi-source batch replace before modifying existing history", async () => {
    const original = await store.save({ ...save, title: "原始记录" });
    const exported = await store.exportRecords({
      ...book,
      sourceTitle: "来源",
      recordIds: [original.id]
    });
    const template = exported.records[0]!.text;
    const half = Math.ceil((MANUAL_REVISION_MAX_RECORDS_PER_BOOK + 1) / 2);
    const batchOne = Array.from({ length: half }, (_, i) =>
      template.replaceAll(
        original.id,
        `mr_batch1_${String(i).padStart(3, "0")}`
      )
    );
    const batchTwo = Array.from(
      { length: MANUAL_REVISION_MAX_RECORDS_PER_BOOK + 1 - half },
      (_, i) =>
        template.replaceAll(
          original.id,
          `mr_batch2_${String(i).padStart(3, "0")}`
        )
    );

    await expect(
      store.importRecords({
        ...book,
        sourceTitle: "批次一",
        replace: true,
        source: {
          kind: "batch",
          sources: [
            {
              sourceTitle: "文件一",
              source: { kind: "texts", texts: batchOne }
            },
            {
              sourceTitle: "文件二",
              source: { kind: "texts", texts: batchTwo }
            }
          ]
        }
      })
    ).rejects.toMatchObject({ code: "manual_revisions.limit_reached" });

    expect((await store.list(book)).map((r) => r.id)).toEqual([original.id]);
    expect(
      (
        await store.read({
          ...book,
          recordId: original.id,
          includeFullText: true
        })
      ).beforeText
    ).toBe(beforeText);
  });

  it("rolls back original records and snapshots when replace commit fails mid-write", async () => {
    const first = await store.save({ ...save, title: "保留记录一" });
    const second = await store.save({ ...save, title: "保留记录二" });
    const exported = await store.exportRecords({
      ...book,
      sourceTitle: "来源",
      recordIds: [first.id]
    });
    const template = exported.records[0]!.text;
    const incomingOne = template
      .replaceAll(first.id, "mr_incoming_01")
      .replace("保留记录一", "导入一");
    const incomingTwo = template
      .replaceAll(first.id, "mr_incoming_02")
      .replace("保留记录一", "导入二");

    let commitMoves = 0;
    const failingStore = new ManualRevisionStore(async () => root, {
      rename: async (from, to) => {
        if (to.startsWith(formal)) {
          commitMoves += 1;
          if (commitMoves === 2) {
            throw new Error("Simulated disk write interruption");
          }
        }
        await rename(from, to);
      }
    });

    await expect(
      failingStore.importRecords({
        ...book,
        sourceTitle: "中断导入",
        replace: true,
        source: { kind: "texts", texts: [incomingOne, incomingTwo] }
      })
    ).rejects.toThrow("Simulated disk write interruption");

    // Both original records and snapshots must be restored cleanly
    expect((await store.list(book)).map((r) => r.id).sort()).toEqual(
      [first.id, second.id].sort()
    );
    for (const id of [first.id, second.id]) {
      const readBack = await store.read({
        ...book,
        recordId: id,
        includeFullText: true
      });
      expect(readBack.fullTextAvailable).toBe(true);
      expect(readBack.beforeText).toBe(beforeText);
      expect(readBack.afterText).toBe(afterText);
    }
    // Staging directory must be cleaned up
    const localEntries = await readdir(local);
    expect(localEntries.filter((name) => name.startsWith(".replace-"))).toEqual(
      []
    );
  });

  it("changes summary contentVersion when only a change reason is updated", async () => {
    const saved = await store.save({ ...save, title: "仅改理由" });
    const changeId = save.changes[0]!.id;
    const firstUpdate = await store.updateMeta({
      ...book,
      recordId: saved.id,
      changesPatch: [{ id: changeId, reason: "原因甲" }]
    });
    const secondUpdate = await store.updateMeta({
      ...book,
      recordId: saved.id,
      changesPatch: [{ id: changeId, reason: "原因乙" }]
    });

    expect(firstUpdate.title).toBe(secondUpdate.title);
    expect(firstUpdate.overallNote).toBe(secondUpdate.overallNote);
    expect(firstUpdate.savedAt).toBe(secondUpdate.savedAt);
    expect(firstUpdate.stats).toEqual(secondUpdate.stats);
    expect(firstUpdate.contentVersion).toBeTruthy();
    expect(secondUpdate.contentVersion).toBeTruthy();
    expect(secondUpdate.contentVersion).not.toBe(firstUpdate.contentVersion);
    expect((await store.list(book))[0]!.contentVersion).toBe(
      secondUpdate.contentVersion
    );
  });
});
