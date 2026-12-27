import { describe, expect, it, vi } from "vitest";
import type {
  PlazaContentType,
  PublicManualRevisionRecord
} from "@deepwrite/contracts";
import type { PlazaPageApi } from "./usePlaza";
import { usePlazaPublish } from "./usePlazaPublish";

const record = (id: string): PublicManualRevisionRecord => ({
  id,
  title: `记录 ${id}`,
  overallNote: "",
  savedAt: "2030-01-01T00:00:00Z",
  changes: [
    {
      id: "chg_1",
      kind: "replace",
      before: "旧",
      after: "新",
      beforeStart: 1,
      afterStart: 1,
      contextBefore: "",
      contextAfter: "",
      reason: "",
      possibleNoise: false
    }
  ]
});
const target = {
  contentType: "experience",
  id: "item-1",
  title: "名称",
  overview: "",
  version: 2
} as const;
const detail = (overrides: Record<string, unknown> = {}) => ({
  ...target,
  workspaceType: "short",
  content: "已发布的规则",
  records: [],
  ...overrides
});

function harness(contentType: PlazaContentType = "experience") {
  const plaza = {
    detail: vi.fn(async (): Promise<unknown> => detail()),
    publish: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined)
  };
  const manualRevisions = {
    summarizeBooks: vi.fn(async () => [
      { workspace: "short", bookId: "a", experienceCharacters: 5 },
      { workspace: "long", bookId: "b", experienceCharacters: 0 }
    ]),
    readExperience: vi.fn(async () => ({ content: "甲的规则" })),
    publicRecords: vi.fn(async () => ({
      records: [record("mr_0001"), record("mr_0002")],
      invalid: 0
    })),
    writeExperience: vi.fn()
  };
  const onSubmitted = vi.fn(async () => undefined);
  const form = usePlazaPublish({
    contentType,
    api: () => ({ plaza, manualRevisions }) as unknown as PlazaPageApi,
    books: () => [
      { workspace: "short", bookId: "a", title: "甲", tag: "短篇" },
      { workspace: "long", bookId: "b", title: "乙", tag: "长篇" }
    ],
    onSubmitted
  });
  return { form, plaza, manualRevisions, onSubmitted };
}

describe("publishing experience to the plaza", () => {
  it("publishes an edited copy without records unless asked, and never writes the book", async () => {
    const { form, plaza, manualRevisions, onSubmitted } = harness();
    await form.loadSources();
    expect(form.sourceOptions.value.map(({ label }) => label)).toEqual(["甲"]);
    await form.selectSource("short:a");
    form.title.value = "短篇经验";
    form.content.value = "删改后的规则";
    await form.submit();
    expect(plaza.publish).toHaveBeenCalledWith({
      contentType: "experience",
      workspaceType: "short",
      title: "短篇经验",
      overview: "",
      content: "删改后的规则"
    });
    expect(manualRevisions.writeExperience).not.toHaveBeenCalled();
    expect(onSubmitted).toHaveBeenCalledOnce();
  });

  it("selects every record once turned on and leaves out those taken off", async () => {
    const { form, plaza } = harness();
    await form.loadSources();
    await form.selectSource("short:a");
    form.title.value = "名称";
    form.records.setEnabled(true);
    form.records.toggle("mr_0001");
    await form.submit();
    expect(plaza.publish).toHaveBeenCalledWith(
      expect.objectContaining({ records: [record("mr_0002")] })
    );
  });

  it("does not publish an empty choice of records or an empty experience", async () => {
    const { form, plaza } = harness();
    await form.loadSources();
    await form.selectSource("short:a");
    form.title.value = "名称";
    form.records.setEnabled(true);
    form.records.toggle("mr_0001");
    form.records.toggle("mr_0002");
    await form.submit();
    form.records.setEnabled(false);
    form.content.value = " \n";
    await form.submit();
    expect(plaza.publish).not.toHaveBeenCalled();
  });

  it("keeps published records without their book and lets the author drop them", async () => {
    const { form, plaza } = harness();
    const records = [record("mr_gone"), record("mr_0001")];
    plaza.detail.mockResolvedValue(detail({ records }));
    await form.startEdit(target);
    await form.submit();
    expect(plaza.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        publication: expect.objectContaining({ records })
      })
    );
    await form.startEdit(target);
    form.records.setEnabled(false);
    await form.submit();
    expect(plaza.update).toHaveBeenLastCalledWith({
      id: "item-1",
      version: 2,
      publication: expect.not.objectContaining({ records: expect.anything() })
    });
  });

  it("offers a book's other records without ticking them while editing", async () => {
    const { form, plaza } = harness();
    plaza.detail.mockResolvedValue(detail({ records: [record("mr_0001")] }));
    await form.loadSources();
    await form.startEdit(target);
    await form.selectSource("short:a");
    expect(form.records.records.value.map(({ id }) => id)).toEqual([
      "mr_0001",
      "mr_0002"
    ]);
    expect(form.records.chosen.value.map(({ id }) => id)).toEqual(["mr_0001"]);
  });

  it("keeps the edited text after a version conflict and retries on the newer version", async () => {
    const { form, plaza } = harness();
    plaza.detail
      .mockResolvedValueOnce(detail())
      .mockResolvedValueOnce(detail({ version: 5, content: "别处改的" }));
    await form.startEdit(target);
    form.content.value = "我的修改";
    plaza.update.mockRejectedValueOnce(new Error("内容已有新版本"));
    await form.submit();
    expect(form.content.value).toBe("我的修改");
    await form.submit();
    expect(plaza.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "item-1", version: 5 })
    );
  });
});
