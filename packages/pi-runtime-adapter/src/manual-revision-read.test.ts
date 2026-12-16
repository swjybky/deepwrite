import { describe, expect, it, vi } from "vitest";
import {
  MANUAL_REVISION_EXPERIENCE_PATH,
  type ManualRevisionRecordSummary,
  type ManualRevisionRecord
} from "@deepwrite/contracts";
import {
  createCoreManualRevisionReader,
  executeManualRevisionRead,
  formatManualRevisionCatalog,
  formatManualRevisionExperience,
  formatManualRevisionRecord,
  type ManualRevisionCommandExecutor,
  type ManualRevisionReader
} from "./manual-revision-read";
import { experience } from "./manual-revision.test-support";

const time = "2026-11-18T12:00:00.000Z";
const summary: ManualRevisionRecordSummary = {
  id: "mr_0001",
  bookId: "book",
  workspace: "short",
  target: { workspace: "catalog", bookId: "book", documentId: "section" },
  targetKey: "catalog:book:section",
  fileName: "manual-revisions/mr_0001.md",
  title: "语气调整",
  documentTitle: "第一章",
  documentPath: ["第一章"],
  overallNote: "少用副词",
  startedAt: time,
  savedAt: time,
  stats: { changeCount: 2, includedCount: 1, addedChars: 1, deletedChars: 3 },
  analysisLinks: [
    {
      sessionId: "s",
      experienceFile: MANUAL_REVISION_EXPERIENCE_PATH,
      analyzedAt: time
    }
  ]
};
const change = {
  id: "c1",
  kind: "replace" as const,
  before: "缓缓走",
  after: "走",
  beforeStart: 1,
  afterStart: 1,
  contextBefore: "他",
  contextAfter: "进来",
  reason: "留白",
  included: true,
  possibleNoise: false,
  coarse: false
};
const record: ManualRevisionRecord = {
  ...summary,
  schemaVersion: 1,
  beforeSha256: "a".repeat(64),
  afterSha256: "b".repeat(64),
  fullTextAvailable: false,
  changes: [
    change,
    {
      ...change,
      id: "c2",
      before: "excluded text",
      reason: "excluded reason",
      included: false
    }
  ]
};
function reader(): ManualRevisionReader {
  return {
    list: async () => [
      { ...summary, id: "mr_0000", savedAt: "2025-01-01T00:00:00.000Z" },
      summary
    ],
    read: vi.fn(async (id) => (id === record.id ? record : null)),
    readExperience: async () => experience
  };
}

describe("manual revisions", () => {
  it.each([undefined, "", "list", "manual_revisions"])(
    "catalog via %s",
    async (id) => {
      const text = await executeManualRevisionRead(reader(), { id }, "zh-CN");
      for (const fragment of [
        "本书沉淀经验",
        time,
        "10 字",
        "共 2 条",
        "语气调整",
        "第一章",
        "1/2",
        "已沉淀",
        "少用副词"
      ])
        expect(text).toContain(fragment);
      expect(text.indexOf("mr_0001")).toBeLessThan(text.indexOf("mr_0000"));
      expect(text).not.toContain(".md");
    }
  );
  it("orders the newest 30, counts all records and limits notes", () => {
    const records = Array.from({ length: 31 }, (_, i) => ({
      ...summary,
      id: "mr_date" + i,
      savedAt: new Date(i * 1000).toISOString(),
      overallNote: "x".repeat(150)
    }));
    const text = formatManualRevisionCatalog(records, experience, "en-US");
    expect(text).toContain("31 total, latest 30");
    expect(text).not.toContain("mr_date0");
    expect(text).toContain("mr_date30");
    expect(text).not.toContain("x".repeat(121));
  });
  it.each(["latest", "manual_revision_latest", "mr_0001"])(
    "reads only included changes via %s",
    async (id) => {
      const r = reader();
      const text = await executeManualRevisionRead(r, { id }, "zh-CN");
      expect(r.read).toHaveBeenCalledWith(record.id, undefined);
      for (const fragment of [
        "[前文上下文] 他",
        "[改前] 缓缓走",
        "[改后] 走",
        "[后文上下文] 进来",
        "[作者理由] 留白",
        "已省略 1 处作者排除的字词微调"
      ])
        expect(text).toContain(fragment);
      expect(text).not.toContain("excluded");
      const en = formatManualRevisionRecord(record, "en-US");
      expect(en).toContain("[Author reason] 留白");
      expect(en).toContain("Omitted 1 author-excluded minor edit(s)");
      expect(en).not.toContain("excluded reason");
      expect(
        formatManualRevisionRecord(record, "en-US", { offset: 1, limit: 4 })
      ).toBe(en.slice(1, 5));
    }
  );
  it.each(["experience", "manual_revision_experience"])(
    "slices %s by Unicode characters and caps at 50000",
    async (id) => {
      const r = reader();
      r.readExperience = async () => ({
        ...experience,
        content: "😀abc" + "x".repeat(51000) + "yz"
      });
      const run = (params: object) =>
        executeManualRevisionRead(r, { id, ...params }, "en-US");
      expect(await run({ head: 2 })).toBe("😀a");
      expect(await run({ tail: 2 })).toBe("yz");
      expect(await run({ offset: 1, limit: 3 })).toBe("abc");
      expect(await run({ range: "tail", max_chars: 1 })).toBe("z");
      expect(Array.from(await run({ limit: 90000 }))).toHaveLength(50000);
      await expect(run({ head: 1, tail: 2 })).rejects.toThrow();
      expect(formatManualRevisionExperience(experience, "en-US")).toBe(
        experience.content
      );
    }
  );
  it("distinguishes missing samples, experience and a missing record", async () => {
    const empty = {
      ...reader(),
      list: async () => [],
      readExperience: async () => ({
        ...experience,
        exists: false,
        content: ""
      })
    };
    expect(await executeManualRevisionRead(empty, {}, "en-US")).toContain(
      "Manual Edit Recording"
    );
    expect(await executeManualRevisionRead(empty, { id: "latest" })).toContain(
      "暂无手搓修改记录"
    );
    expect(
      await executeManualRevisionRead(empty, { id: "experience" })
    ).toContain("暂无沉淀经验");
    expect(
      await executeManualRevisionRead(empty, { id: "mr_gone" }, "en-US")
    ).toContain("not found");
  });
  it("binds read-only commands to the run and book, parses Core results and propagates abort signals", async () => {
    const execute = vi.fn<ManualRevisionCommandExecutor>(async (command) => ({
      status: "accepted",
      requestId: command.id,
      payload:
        command.type === "manualRevisions.list"
          ? [summary]
          : command.type === "manualRevisions.read"
            ? record
            : experience
    }));
    const signal = new AbortController().signal;
    const r = createCoreManualRevisionReader(
      {
        prompt: "",
        sessionId: "s",
        runId: "r",
        manualRevisionCommandExecutor: execute,
        signal
      },
      "short",
      "book"
    )!;
    expect(await r.list()).toEqual([summary]);
    expect(await r.read(record.id)).toEqual(record);
    expect(await r.readExperience()).toEqual(experience);
    for (const [command, passed] of execute.mock.calls) {
      expect(command.context).toMatchObject({
        sessionId: "s",
        runId: "r",
        resourceId: "book"
      });
      expect(command.payload).toMatchObject({
        workspace: "short",
        bookId: "book"
      });
      expect(passed).toBe(signal);
    }
    execute.mockResolvedValueOnce({
      status: "rejected",
      requestId: "a",
      error: { code: "manual_revisions.not_found", message: "gone" }
    });
    expect(await r.read(record.id)).toBeNull();
    execute.mockResolvedValueOnce({
      status: "accepted",
      requestId: "b",
      payload: {}
    });
    await expect(r.readExperience()).rejects.toThrow();
  });
});
