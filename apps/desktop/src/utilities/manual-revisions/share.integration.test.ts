import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MANUAL_REVISION_MAX_RECORDS_PER_BOOK,
  MANUAL_REVISION_WORKSPACES,
  manualRevisionSourceTitle,
  type ManualRevisionRecordSummary,
  type ManualRevisionWorkspace
} from "@deepwrite/contracts";
import {
  computeManualRevisionChanges,
  joinManualRevisionShareFile,
  splitManualRevisionShareFile
} from "@deepwrite/shared";
import { ManualRevisionStore } from "./store";

const beforeText = "旧句\n\n<!-- dw:record=mr_fake -->\n---\nschemaVersion: 9";
const afterText = "新句\n\n结尾";
const bookIdPrefix = (workspace: ManualRevisionWorkspace) =>
  workspace === "long" ? "longbook_" : "book_";
const book = (workspace: ManualRevisionWorkspace, name = "target") => ({
  workspace,
  bookId: `${bookIdPrefix(workspace)}${workspace}-${name}`
});
const source = book("short", "source");
const sourceTitle = "雨夜旧书店";
let root: string, store: ManualRevisionStore;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dw-revision-share-"));
  store = new ManualRevisionStore(async ({ projectId }) => {
    if (projectId.endsWith("missing")) throw new Error("missing");
    const path = join(root, projectId);
    await mkdir(path, { recursive: true });
    return path;
  });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function saveRecord(title: string): Promise<ManualRevisionRecordSummary> {
  return store.save({
    workspace: source.workspace,
    target: {
      workspace: "catalog",
      bookId: source.bookId,
      documentId: "draft-1"
    },
    documentTitle: "第一节",
    documentPath: ["正文"],
    title,
    overallNote: "备注",
    beforeText,
    afterText,
    changes: computeManualRevisionChanges(beforeText, afterText)
  });
}

describe("sharing manual revision records", () => {
  it.each(MANUAL_REVISION_WORKSPACES)(
    "copies records into a %s book that the store can use normally",
    async (workspace) => {
      const target = book(workspace);
      const saved = await saveRecord("第一版");
      await store.updateMeta({
        ...source,
        recordId: saved.id,
        appendAnalysisLink: {
          experienceFile: "manual-revisions/distilled-experience.md",
          analyzedAt: saved.savedAt
        }
      });
      const input = {
        ...target,
        sourceTitle,
        source: { kind: "book", ...source } as const
      };
      expect(await store.importRecords(input)).toEqual({
        added: 1,
        skipped: 0,
        invalid: 0
      });
      expect(await store.importRecords(input)).toEqual({
        added: 0,
        skipped: 1,
        invalid: 0
      });
      const [listed] = await store.list(target);
      expect(listed).toMatchObject({
        ...target,
        id: saved.id,
        title: "第一版",
        documentTitle: "《雨夜旧书店》第一节",
        analysisLinks: []
      });
      expect(manualRevisionSourceTitle(listed!)).toBe(sourceTitle);
      expect(manualRevisionSourceTitle(saved)).toBeNull();
      const read = { ...target, recordId: saved.id, includeFullText: true };
      const original = await store.read({ ...source, recordId: saved.id });
      const copied = await store.read(read);
      expect(copied.changes).toEqual(original.changes);
      expect(copied.fullTextAvailable).toBe(false);
      await store.updateMeta({ ...target, recordId: saved.id, title: "改名" });
      expect((await store.list(target))[0]!.title).toBe("改名");

      const onward = book("script", "onward");
      await store.importRecords({
        ...onward,
        sourceTitle: "中转书",
        source: { kind: "book", ...target }
      });
      expect(manualRevisionSourceTitle((await store.list(onward))[0]!)).toBe(
        sourceTitle
      );
      expect(
        await store.delete({ ...target, recordId: saved.id })
      ).toMatchObject({ deleted: true });
    }
  );

  it("exports chosen records to a file another book can load", async () => {
    const [first] = [await saveRecord("甲"), await saveRecord("乙")];
    const exported = await store.exportRecords({
      ...source,
      sourceTitle,
      recordIds: [first!.id]
    });
    expect(exported.records.map(({ id }) => id)).toEqual([first!.id]);
    const file = joinManualRevisionShareFile({
      experience: "经验",
      records: exported.records
    });
    const { experience, records } = splitManualRevisionShareFile(file);
    expect(experience).toBe("经验");
    const target = book("mystery");
    expect(
      await store.importRecords({
        ...target,
        sourceTitle: "文件名",
        source: { kind: "texts", texts: [...records, "坏记录"] }
      })
    ).toEqual({ added: 1, skipped: 0, invalid: 1 });
    const [listed] = await store.list(target);
    expect(manualRevisionSourceTitle(listed!)).toBe(sourceTitle);
    expect(
      (await store.read({ ...target, recordId: first!.id })).changes
    ).toEqual((await store.read({ ...source, recordId: first!.id })).changes);
  });

  it("writes nothing when the target would exceed its limit", async () => {
    await saveRecord("甲");
    await saveRecord("乙");
    const target = book("long");
    const directory = join(root, target.bookId, "manual-revisions");
    await mkdir(directory, { recursive: true });
    for (let i = 1; i < MANUAL_REVISION_MAX_RECORDS_PER_BOOK; i += 1)
      await writeFile(join(directory, `mr_seed${i}.md`), "seed");
    const before = await readdir(directory);
    await expect(
      store.importRecords({
        ...target,
        sourceTitle,
        source: { kind: "book", ...source }
      })
    ).rejects.toMatchObject({ code: "manual_revisions.limit_reached" });
    expect(await readdir(directory)).toEqual(before);
  });

  it("lets two books share with each other at the same time", async () => {
    const target = book("wemedia");
    const saved = await saveRecord("甲");
    const [there, back] = await Promise.all([
      store.importRecords({
        ...target,
        sourceTitle,
        source: { kind: "book", ...source }
      }),
      store.importRecords({
        ...source,
        sourceTitle: "目标书",
        source: { kind: "book", ...target }
      })
    ]);
    expect(there.added).toBe(1);
    expect(back.added).toBe(0);
    expect((await store.list(source)).map(({ id }) => id)).toEqual([saved.id]);
  });

  it("summarizes readable books without parsing their records", async () => {
    await saveRecord("甲");
    await store.writeExperience({ ...source, content: " 经验\n" });
    await writeFile(
      join(root, source.bookId, "manual-revisions", "mr_broken.md"),
      "坏记录"
    );
    const empty = book("academic");
    expect(
      await store.summarizeBooks({
        books: [source, empty, book("script", "missing")]
      })
    ).toEqual([
      { ...source, experienceCharacters: 2, recordCount: 2 },
      { ...empty, experienceCharacters: 0, recordCount: 0 }
    ]);
  });
});
