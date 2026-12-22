import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia } from "pinia";
import { h } from "vue";
import type {
  ExternalAgentSelection,
  LocalAgentAction,
  LocalAgentProvider
} from "@deepwrite/contracts/renderer";
import { compileClientRender } from "../../../test-utils/vueClientRender.mjs";
import { mountAntigravityView, settle } from "./antigravityView.test-support";

vi.mock("./AgentTeamSwitch.vue", async (importOriginal) => {
  const { default: component } =
    await importOriginal<typeof import("./AgentTeamSwitch.vue")>();
  return {
    default: Object.assign({}, component, {
      render: compileClientRender(
        new URL("./AgentTeamSwitch.vue", import.meta.url)
      )
    })
  };
});

vi.mock("./ExternalAgentDefaultList.vue", async (importOriginal) => {
  const { default: component } =
    await importOriginal<typeof import("./ExternalAgentDefaultList.vue")>();
  return {
    default: Object.assign({}, component, {
      render: compileClientRender(
        new URL("./ExternalAgentDefaultList.vue", import.meta.url)
      )
    })
  };
});

let unmount: (() => void) | undefined;
beforeEach(() => vi.resetModules());
afterEach(() => {
  unmount?.();
  unmount = undefined;
  vi.unstubAllGlobals();
});

async function mountPanel(
  provider: LocalAgentProvider,
  initial: ExternalAgentSelection | null = null
) {
  vi.stubGlobal("window", {
    deepwrite: {
      localAgent: {
        setup: async (_: LocalAgentProvider, action: LocalAgentAction) => ({
          provider,
          state: action === "disable" ? "disabled" : "ready",
          enabled: action !== "disable",
          useSystemProxy: true,
          pinned: false,
          version: "1.0.0",
          models: ["one", "two"].map((id) => ({
            id,
            name: `Model ${id}`,
            thoughtLevels: []
          }))
        })
      }
    }
  });
  const { default: component } = await import("./LocalAgentSettingsPanel.vue");
  const { useSettingsStore } = await import("../stores/settingsStore");
  const Panel = Object.assign({}, component, {
    render: compileClientRender(
      new URL("./LocalAgentSettingsPanel.vue", import.meta.url)
    )
  });
  const pinia = createPinia();
  const store = useSettingsStore(pinia);
  store.markLoaded("general", {
    ...store.generalSettings,
    defaultExternalAgent: initial
  });
  const view = mountAntigravityView(
    () =>
      h(Panel, {
        provider,
        onUpdateDefaultAgent: (selection: ExternalAgentSelection | null) => {
          store.generalSettings = {
            ...store.generalSettings,
            defaultExternalAgent: selection
          };
        }
      }),
    pinia
  );
  unmount = view.unmount;
  await vi.waitFor(() => expect(view.root.content).toContain("Model two"));
  return { ...view, store };
}

describe.each(["codex", "claude-code"] as const)(
  "%s default for new books",
  (provider) => {
    it("sets, replaces and removes the default from the model list", async () => {
      const { root, store } = await mountPanel(provider, {
        provider: "antigravity",
        model: "one"
      });
      expect(root.button("取消默认")).toBeUndefined();

      root.button("设为新书默认")!.click();
      await settle();
      expect(store.generalSettings.defaultExternalAgent).toEqual({
        provider,
        model: "one"
      });
      expect(root.content).toContain("Model one 新书默认");

      root.button("取消默认")!.click();
      await settle();
      expect(store.generalSettings.defaultExternalAgent).toBeNull();
    });

    it("keeps an unlisted default removable", async () => {
      const { root, store } = await mountPanel(provider, {
        provider,
        model: "retired"
      });
      expect(root.content).toContain("retired 新书默认当前模型不可用");
      root.button("取消默认")!.click();
      expect(store.generalSettings.defaultExternalAgent).toBeNull();
    });

    it("drops its own default when it is turned off", async () => {
      const { root, store } = await mountPanel(provider, {
        provider,
        model: "one"
      });
      const enable = root.find(
        (node) =>
          node.attrs.role === "switch" &&
          String(node.attrs["aria-label"]).startsWith("在短篇")
      )!;
      (enable.attrs.onChange as (event: unknown) => void)({
        target: { checked: false }
      });
      await vi.waitFor(() =>
        expect(store.generalSettings.defaultExternalAgent).toBeNull()
      );
    });
  }
);
