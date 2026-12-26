import { describe, expect, it, vi } from "vitest";
import {
  plazaPresetId,
  type MarketplaceSession,
  type PlazaContentType,
  type PlazaPage,
  type PlazaSummary
} from "@deepwrite/contracts";
import { usePlaza, type PlazaPageApi } from "./usePlaza";
import { usePlazaPublish } from "./usePlazaPublish";

const session = { authenticated: true } as MarketplaceSession;
const base = {
  id: "item-1",
  title: "名称",
  overview: "",
  version: 2,
  status: "published" as const,
  enabled: true,
  downloadCount: 0,
  likeCount: 0,
  likedByMe: false,
  ownerName: "林墨",
  updatedAt: "2030-01-01T00:00:00Z"
};
const preset: PlazaSummary = {
  ...base,
  contentType: "dw_preset",
  personaName: "掌世者",
  groupCount: 1,
  modeCount: 1
};
const experience: PlazaSummary = {
  ...base,
  contentType: "experience",
  workspaceType: "short",
  characterCount: 2
};
const pageOf = (...items: PlazaSummary[]): PlazaPage => ({
  items,
  page: 1,
  total: items.length,
  totalPages: 1
});

function harness(contentType: PlazaContentType) {
  const plaza = {
    list: vi.fn(async () => pageOf()),
    detail: vi.fn(),
    publish: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined),
    installPreset: vi.fn(),
    countDownload: vi.fn(async () => true)
  };
  const dwPreset = {
    list: vi.fn(async () => ({ presets: [] as unknown[], invalid: [] }))
  };
  const manualRevisions = {
    summarizeBooks: vi.fn(async () => [
      { workspace: "short", bookId: "a", experienceCharacters: 5 },
      { workspace: "long", bookId: "b", experienceCharacters: 0 }
    ]),
    readExperience: vi.fn(async () => ({ content: "甲的规则" })),
    writeExperience: vi.fn()
  };
  const api = () =>
    ({
      plaza,
      dwPreset,
      manualRevisions,
      marketplace: { session: async () => session }
    }) as unknown as PlazaPageApi;
  const controller = usePlaza({
    contentType,
    api,
    initialSession: session,
    onSessionChange: vi.fn()
  });
  const onSubmitted = vi.fn(async () => undefined);
  const form = usePlazaPublish({
    contentType,
    api,
    books: () => [
      { workspace: "short", bookId: "a", title: "甲", tag: "短篇" },
      { workspace: "long", bookId: "b", title: "乙", tag: "长篇" }
    ],
    onSubmitted
  });
  return { controller, form, plaza, dwPreset, manualRevisions, onSubmitted };
}

describe("plaza", () => {
  it("shows the newest search even when an older answer arrives later", async () => {
    const { controller, plaza } = harness("experience");
    let answerFirst!: (page: PlazaPage) => void;
    plaza.list
      .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce(pageOf({ ...experience, id: "new" }));
    const first = controller.loadBrowse(1);
    await controller.loadBrowse(1);
    answerFirst(pageOf({ ...experience, id: "old" }));
    await first;
    expect(controller.browse.items.map(({ id }) => id)).toEqual(["new"]);
    expect(controller.browse.loading).toBe(false);
  });

  it("tells an installed version from an older one", async () => {
    const { controller, plaza, dwPreset } = harness("dw_preset");
    dwPreset.list.mockResolvedValue({
      presets: [{ id: plazaPresetId("item-1", 1) }],
      invalid: []
    });
    await controller.restoreSession();
    const fresh = controller.useAction({ ...preset, id: "item-10" });
    const update = controller.useAction(preset);
    expect(update.disabled).toBe(false);
    expect(update.label).not.toBe(fresh.label);

    dwPreset.list.mockResolvedValue({
      presets: [{ id: plazaPresetId("item-1", 2) }],
      invalid: []
    });
    plaza.installPreset.mockResolvedValue({
      preset: { name: "名称" },
      downloadCounted: true
    });
    await controller.use(preset);
    expect(controller.useAction(preset).disabled).toBe(true);
    await controller.use(preset);
    expect(plaza.installPreset).toHaveBeenCalledOnce();
  });

  it("does not offer content that is not listed yet", () => {
    const { controller } = harness("experience");
    expect(
      controller.useAction({ ...experience, status: "pending" }).disabled
    ).toBe(true);
    expect(
      controller.useAction({ ...experience, enabled: false }).disabled
    ).toBe(true);
  });
});

describe("publishing to the plaza", () => {
  it("publishes an edited copy of a book's experience and never writes the book", async () => {
    const { form, plaza, manualRevisions, onSubmitted } = harness("experience");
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

  it("keeps the edited text after a version conflict and retries on the newer version", async () => {
    const { form, plaza } = harness("experience");
    plaza.detail
      .mockResolvedValueOnce({ ...experience, content: "旧" })
      .mockResolvedValueOnce({
        ...experience,
        version: 5,
        content: "别处改的"
      });
    await form.startEdit(experience);
    form.content.value = "我的修改";
    plaza.update.mockRejectedValueOnce(new Error("内容已有新版本"));
    await form.submit();
    expect(form.content.value).toBe("我的修改");
    await form.submit();
    expect(plaza.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "item-1", version: 5 })
    );
  });

  it("does not submit an empty experience", async () => {
    const { form, plaza } = harness("experience");
    form.workspaceType.value = "short";
    form.title.value = "名称";
    form.content.value = " \n";
    await form.submit();
    expect(plaza.publish).not.toHaveBeenCalled();
  });
});
