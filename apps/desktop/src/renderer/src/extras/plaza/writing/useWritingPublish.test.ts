import { describe, expect, it, vi } from "vitest";
import type { PlazaApi, PlazaWritingDetail } from "@deepwrite/contracts";
import { CUSTOM_PROVIDER, useWritingPublish } from "./useWritingPublish";

const providers = [
  {
    id: "p1",
    name: "提供商一",
    models: [
      { id: "m1", name: "模型甲", thinkingLevels: ["低", "高"] },
      { id: "m2", name: "模型乙", thinkingLevels: [] }
    ]
  }
];
const item = (overrides: Partial<PlazaWritingDetail> = {}) =>
  ({
    contentType: "writing_sample",
    id: "w1",
    title: "渡口",
    overview: "",
    version: 3,
    body: "正文",
    writing: {
      modelId: "m1",
      provider: "提供商一",
      model: "模型甲",
      thinkingLevel: "高"
    },
    contentLocked: false,
    ...overrides
  }) as PlazaWritingDetail;

function harness(existing = item()) {
  const plaza = {
    writingModels: vi.fn(async () => providers),
    detail: vi.fn(async () => existing),
    publish: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined)
  };
  const onPublished = vi.fn();
  const form = useWritingPublish({
    api: () => plaza as unknown as PlazaApi,
    onPublished,
    onUnavailable: vi.fn()
  });
  return { form, plaza, onPublished };
}

describe("publishing a writing sample", () => {
  it("asks for the level of a model that has levels, and forgets it with the model", async () => {
    const { form, plaza, onPublished } = harness();
    await form.open();
    Object.assign(form.draft, { title: "渡口", body: "正文" });
    await form.submit();
    form.setProvider("p1");
    form.setModel("m1");
    await form.submit();
    expect(plaza.publish).not.toHaveBeenCalled();
    form.draft.level = "default";
    await form.submit();
    expect(plaza.publish).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sample: { body: "正文", modelId: "m1", thinkingLevel: "default" }
      })
    );
    form.setModel("m2");
    await form.submit();
    expect(plaza.publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ sample: { body: "正文", modelId: "m2" } })
    );
    expect(onPublished).toHaveBeenCalledTimes(2);
  });

  it("sends a typed-in model instead of a listed one", async () => {
    const { form, plaza } = harness();
    await form.open();
    form.setProvider("p1");
    form.setModel("m1");
    form.setProvider(CUSTOM_PROVIDER);
    Object.assign(form.draft, { title: "渡口", body: "正文" });
    await form.submit();
    expect(plaza.publish).not.toHaveBeenCalled();
    form.draft.customModel = " 新模型 ";
    await form.submit();
    expect(plaza.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        sample: { body: "正文", customModel: "新模型" }
      })
    );
  });

  it("counts code points against the limit", async () => {
    const { form, plaza } = harness();
    await form.open();
    form.setProvider("p1");
    form.setModel("m2");
    form.draft.title = "渡口";
    form.draft.body = "𠮷".repeat(20_001);
    await form.submit();
    expect(plaza.publish).not.toHaveBeenCalled();
    form.draft.body = "𠮷".repeat(20_000);
    await form.submit();
    expect(plaza.publish).toHaveBeenCalledOnce();
  });

  it("changes only the title and notes once approved, even mid-edit", async () => {
    const { form, plaza, onPublished } = harness();
    await form.open("w1");
    expect(form.draft).toMatchObject({
      provider: "p1",
      modelId: "m1",
      level: "高"
    });
    form.draft.title = "新渡口";
    plaza.update.mockRejectedValueOnce(new Error("body_locked"));
    plaza.detail.mockResolvedValueOnce(
      item({ version: 4, contentLocked: true })
    );
    await form.submit();
    expect(onPublished).not.toHaveBeenCalled();
    await form.submit();
    expect(plaza.update).toHaveBeenLastCalledWith({
      id: "w1",
      version: 4,
      publication: {
        contentType: "writing_sample",
        title: "新渡口",
        overview: ""
      }
    });
  });

  it("asks again for a model that is no longer offered", async () => {
    const { form, plaza } = harness(
      item({
        writing: {
          modelId: "gone",
          provider: "提供商一",
          model: "旧模型",
          thinkingLevel: ""
        }
      })
    );
    await form.open("w1");
    await form.submit();
    expect(plaza.update).not.toHaveBeenCalled();
    expect(form.draft.body).toBe("正文");
  });
});
