import { afterEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h, nextTick } from "vue";
import { createBlankDwPreset } from "@deepwrite/contracts/renderer";
import { compileClientRender } from "../../../../test-utils/vueClientRender.mjs";
import {
  mountAntigravityView,
  settle
} from "../../components/antigravityView.test-support";
import DwPresetWorkbenchPage from "./DwPresetWorkbenchPage.vue";
import { dwPresetLeaveGuard } from "../../stores/dwPresetLeaveGuard";
import { dwPresetWorkbenchTarget } from "../../stores/dwPresetWorkbenchTarget";
import { uiMessage } from "../../ui-feedback";

async function withRender<T extends object>(
  load: () => Promise<{ default: T }>,
  file: URL
) {
  const { default: component } = await load();
  return {
    default: Object.assign({}, component, {
      render: compileClientRender(file)
    })
  };
}

vi.mock("../../components/AppIcon.vue", () => ({
  default: defineComponent({ render: () => h("svg") })
}));
vi.mock("../../components/PopupSelect.vue", () => ({
  default: defineComponent({ render: () => h("button") })
}));
vi.mock("../analysis-ui/AnalysisPageShell.vue", (importOriginal) =>
  withRender(
    importOriginal as () => Promise<{ default: object }>,
    new URL("../analysis-ui/AnalysisPageShell.vue", import.meta.url)
  )
);
vi.mock("./DwPresetPersonaTab.vue", (importOriginal) =>
  withRender(
    importOriginal as () => Promise<{ default: object }>,
    new URL("./DwPresetPersonaTab.vue", import.meta.url)
  )
);
vi.mock("./DwPresetPartsTab.vue", () => ({
  default: defineComponent({ render: () => h("div") })
}));
vi.mock("./DwPresetModesTab.vue", () => ({
  default: defineComponent({ render: () => h("div") })
}));
vi.mock("./DwPresetInfoTab.vue", () => ({
  default: defineComponent({ render: () => h("div") })
}));

const Page = Object.assign({}, DwPresetWorkbenchPage, {
  render: compileClientRender(
    new URL("./DwPresetWorkbenchPage.vue", import.meta.url)
  )
});

const preset = {
  ...createBlankDwPreset({ id: "cold", name: "冷面掌世者" }),
  version: 3
};
const cleanups: (() => void)[] = [];

function stubApi() {
  const api = {
    list: vi.fn(async () => ({
      presets: [
        {
          id: "cold",
          name: "冷面掌世者",
          description: "",
          version: 3,
          personaName: "掌世者",
          groupCount: 6,
          variantCount: 0,
          modeCount: 1,
          updatedAt: "2026-01-01T00:00:00.000Z"
        }
      ],
      invalid: [{ fileName: "broken.json", reason: "文件不是有效的 JSON。" }]
    })),
    listTrash: vi.fn(async () => ({ items: [] })),
    get: vi.fn(async () => preset),
    save: vi.fn(async ({ preset: next }: { preset: typeof preset }) => ({
      ...next,
      version: next.version + 1
    }))
  };
  vi.stubGlobal("window", { deepwrite: { dwPreset: api } });
  return api;
}

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
  vi.unstubAllGlobals();
});

describe("DW preset workbench page", () => {
  it("lists the library, edits a preset as a draft and saves it with its loaded version", async () => {
    const api = stubApi();
    const view = mountAntigravityView(() => h(Page));
    cleanups.push(view.unmount);
    await settle();
    await settle();

    expect(view.root.content).toContain("冷面掌世者");
    expect(view.root.content).toContain("broken.json");
    expect(view.root.content).toContain("选择左侧的预设");

    view.root
      .find(
        (node) =>
          node.tag === "button" &&
          String(node.attrs.class).includes("dw-library-item")
      )!
      .click();
    await settle();
    await settle();
    expect(api.get).toHaveBeenCalledWith({ id: "cold" });
    expect(view.root.content).toContain("冷面掌世者v3");
    expect(view.root.content).toContain("所有修改已保存");

    const nameInput = view.root.find(
      (node) => node.tag === "input" && node.value === "掌世者"
    )!;
    nameInput.input("新掌世者");
    await nextTick();
    expect(view.root.content).toContain("有未保存的修改");
    expect(dwPresetLeaveGuard.value).not.toBeNull();

    view.root
      .find(
        (node) =>
          node.tag === "button" &&
          String(node.attrs.class).includes("dw-primary-button")
      )!
      .click();
    await settle();
    await settle();
    expect(api.save).toHaveBeenCalledOnce();
    expect(api.save.mock.calls[0]![0].preset).toMatchObject({
      version: 3,
      persona: { name: "新掌世者" }
    });
    expect(view.root.content).toContain("冷面掌世者v4");
    expect(view.root.content).toContain("所有修改已保存");
    expect(dwPresetLeaveGuard.value).toBeNull();
  });

  it("selects the preset another page asked for once the library is loaded", async () => {
    const api = stubApi();
    dwPresetWorkbenchTarget.value = "cold";
    const view = mountAntigravityView(() => h(Page));
    cleanups.push(view.unmount);
    await settle();
    await settle();
    await settle();
    expect(api.get).toHaveBeenCalledWith({ id: "cold" });
    expect(view.root.content).toContain("冷面掌世者v3");
    expect(dwPresetWorkbenchTarget.value).toBeNull();
  });

  it("says so when the requested preset is not in the library", async () => {
    const api = stubApi();
    const warning = vi.spyOn(uiMessage, "warning").mockReturnValue(0);
    dwPresetWorkbenchTarget.value = "ghost";
    const view = mountAntigravityView(() => h(Page));
    cleanups.push(view.unmount);
    await settle();
    await settle();
    await settle();
    expect(api.get).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining("另存到预设库")
    );
    expect(dwPresetWorkbenchTarget.value).toBeNull();
    warning.mockRestore();
  });
});
