import { describe, expect, it, vi } from "vitest";
import {
  plazaPresetId,
  type PlazaContentType,
  type PlazaSummary
} from "@deepwrite/contracts";
import { usePlaza, type PlazaPageApi } from "./usePlaza";
import { signedInTestAccount } from "./shell/testAccount.test-support";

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
  characterCount: 2,
  recordCount: 0
};
function harness(contentType: PlazaContentType) {
  const plaza = { installPreset: vi.fn() };
  const dwPreset = {
    list: vi.fn(async () => ({ presets: [] as unknown[], invalid: [] }))
  };
  const controller = usePlaza({
    contentType,
    api: () => ({ plaza, dwPreset }) as unknown as PlazaPageApi,
    account: signedInTestAccount()
  });
  return { controller, plaza, dwPreset };
}

describe("plaza", () => {
  it("tells an installed version from an older one", async () => {
    const { controller, plaza, dwPreset } = harness("dw_preset");
    dwPreset.list.mockResolvedValue({
      presets: [{ id: plazaPresetId("item-1", 1) }],
      invalid: []
    });
    await controller.loadLocalPresets();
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
