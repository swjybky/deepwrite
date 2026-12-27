import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MANUAL_REVISION_MAX_RECORDS_PER_BOOK,
  MANUAL_REVISION_WORKSPACES,
  ManualRevisionRecordSchema,
  PublicManualRevisionRecordSchema,
  manualRevisionSourceTitle
} from "@deepwrite/contracts";
import { computeManualRevisionChanges } from "@deepwrite/shared";
import { ManualRevisionStore } from "./store";

const source = { workspace: "short", bookId: "book_secret-source" } as const;
const beforeText = "没有改过的开头\n\n旧句\n\n保留的一段\n\n第二处旧句";
const afterText = "没有改过的开头\n\n新句\n\n保留的一段\n\n第二处新句";
let root: string, store: ManualRevisionStore;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dw-revision-public-"));
  store = new ManualRevisionStore(async ({ projectId }) => {
    const path = join(root, projectId);
    await mkdir(path, { recursive: true });
    return path;
  });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function saveRecord(title = "导语 · 手搓修改（2处）") {
  const saved = await store.save({
    workspace: source.workspace,
    target: {
      workspace: "catalog",
      bookId: source.bookId,
      documentId: "draft-secret"
    },
    documentTitle: "机密章节",
    documentPath: ["机密卷"],
    title,
    overallNote: "节奏",
    beforeText,
    afterText,
    changes: computeManualRevisionChanges(beforeText, afterText)
  });
  await store.updateMeta({
    ...source,
    recordId: saved.id,
    appendAnalysisLink: {
      sessionId: "session-secret",
      experienceFile: "manual-revisions/distilled-experience.md",
      analyzedAt: saved.savedAt
    }
  });
  return saved;
}

describe("records in the form the plaza publishes", () => {
  it("leaves out the book, its documents and changes kept out of distillation", async () => {
    const saved = await saveRecord();
    const [first, second] = (
      await store.read({ ...source, recordId: saved.id })
    ).changes;
    await store.updateMeta({
      ...source,
      recordId: saved.id,
      changesPatch: [{ id: second!.id, included: false }]
    });
    const { records, invalid } = await store.publicRecords(source);
    expect(invalid).toBe(0);
    expect(records).toEqual([
      expect.objectContaining({
        id: saved.id,
        title: "导语 · 手搓修改（2处）",
        overallNote: "节奏"
      })
    ]);
    expect(records[0]!.changes.map(({ id }) => id)).toEqual([first!.id]);
    const text = JSON.stringify(records);
    for (const secret of ["secret", "机密", "Sha256", "第二处新句"])
      expect(text).not.toContain(secret);
  });

  it("does not offer a record without any change to publish, or a broken one", async () => {
    const saved = await saveRecord();
    const { changes } = await store.read({ ...source, recordId: saved.id });
    await store.updateMeta({
      ...source,
      recordId: saved.id,
      changesPatch: changes.map(({ id }) => ({ id, included: false }))
    });
    await writeFile(
      join(root, source.bookId, "manual-revisions", "mr_broken.md"),
      "坏记录"
    );
    expect(await store.publicRecords(source)).toEqual({
      records: [],
      invalid: 1
    });
  });

  it.each(MANUAL_REVISION_WORKSPACES)(
    "loads into a %s book as complete records and skips a repeat",
    async (workspace) => {
      const saved = await saveRecord();
      const { records } = await store.publicRecords(source);
      const target = {
        workspace,
        bookId: workspace === "long" ? "longbook_target" : "book_target"
      };
      const input = {
        ...target,
        sourceTitle: "学《雾港》改对白",
        source: { kind: "published", records } as const
      };
      expect(await store.importRecords(input)).toMatchObject({ added: 1 });
      expect(await store.importRecords(input)).toMatchObject({
        added: 0,
        skipped: 1
      });
      const [listed] = await store.list(target);
      expect(manualRevisionSourceTitle(listed!)).toBe("学〈雾港〉改对白");
      const loaded = await store.read({ ...target, recordId: saved.id });
      expect(ManualRevisionRecordSchema.safeParse(loaded).success).toBe(true);
      expect(loaded).toMatchObject({
        savedAt: saved.savedAt,
        stats: { changeCount: 2, includedCount: 2 },
        fullTextAvailable: false,
        analysisLinks: []
      });
      expect(loaded.changes).toEqual(
        (await store.read({ ...source, recordId: saved.id })).changes
      );
      // The author's records survive being published again from the copy.
      expect((await store.publicRecords(target)).records).toEqual(records);
    }
  );

  it("writes nothing when the published records do not all fit", async () => {
    await saveRecord("甲");
    await saveRecord("乙");
    const { records } = await store.publicRecords(source);
    const target = { workspace: "short", bookId: "book_full" } as const;
    const directory = join(root, target.bookId, "manual-revisions");
    await mkdir(directory, { recursive: true });
    for (let i = 1; i < MANUAL_REVISION_MAX_RECORDS_PER_BOOK; i += 1)
      await writeFile(join(directory, `mr_seed${i}.md`), "seed");
    const before = await readdir(directory);
    await expect(
      store.importRecords({
        ...target,
        sourceTitle: "经验",
        source: { kind: "published", records }
      })
    ).rejects.toMatchObject({ code: "manual_revisions.limit_reached" });
    expect(await readdir(directory)).toEqual(before);
  });

  it("refuses private fields and text that does not match the change kind", async () => {
    await saveRecord();
    const record = (await store.publicRecords(source)).records[0]!;
    const accepts = (value: unknown) =>
      PublicManualRevisionRecordSchema.safeParse(value).success;
    expect(accepts(record)).toBe(true);
    expect(accepts({ ...record, documentPath: [] })).toBe(false);
    expect(accepts({ ...record, changes: [] })).toBe(false);
    expect(
      accepts({
        ...record,
        changes: [{ ...record.changes[0]!, kind: "insert" }]
      })
    ).toBe(false);
  });
});
