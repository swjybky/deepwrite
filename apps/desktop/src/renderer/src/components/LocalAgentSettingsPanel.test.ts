import { afterEach, describe, expect, it, vi } from "vitest";
import { createPinia } from "pinia";
import { h, ref } from "vue";
import type {
  ExternalAgentSelection,
  LocalAgentApi,
  LocalAgentProvider,
  LocalAgentState,
  PiAgentState
} from "@deepwrite/contracts/renderer";
import { useConversationStore } from "../stores/conversationStore";
import { useSettingsStore } from "../stores/settingsStore";
import { useLocalAgentSetup } from "../composables/useLocalAgentSetup";
import { deferred } from "../composables/antigravity.test-support";
import { uiMessageItems, dismissUiMessage } from "../ui-feedback";
import { uiConfirmRequest, settleUiConfirm } from "../ui-confirm";
import { locale } from "../i18n";
import { compileClientRender } from "../../../test-utils/vueClientRender.mjs";
import LocalAgentSettingsPanel from "./LocalAgentSettingsPanel.vue";
import { mountAntigravityView, settle } from "./antigravityView.test-support";
import type { AgentConversationController } from "../composables/useAgentConversation";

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

vi.mock("./ModelSettingsPager.vue", async (importOriginal) => {
  const { default: component } =
    await importOriginal<typeof import("./ModelSettingsPager.vue")>();
  return {
    default: Object.assign({}, component, {
      render: compileClientRender(
        new URL("./ModelSettingsPager.vue", import.meta.url)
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
const Panel = Object.assign({}, LocalAgentSettingsPanel, {
  render: compileClientRender(
    new URL("./LocalAgentSettingsPanel.vue", import.meta.url)
  )
});
afterEach(() => {
  unmount?.();
  unmount = undefined;
  for (const message of uiMessageItems.value) dismissUiMessage(message.id);
  locale.value = "zh-CN";
  vi.unstubAllGlobals();
});

const pi: PiAgentState = {
  subagents: { state: "ready", version: "0.91.0" },
  codexAuthReuse: "available",
  hasOpenAI: false,
  providerCount: 2
};

async function mountPanel(
  provider: LocalAgentProvider,
  initial: ExternalAgentSelection | null = null,
  overrides: Partial<LocalAgentState> = {}
) {
  const state: LocalAgentState = {
    provider,
    state: "ready",
    enabled: true,
    useSystemProxy: true,
    pinned: false,
    version: "1.10.0",
    models: ["one", "two"].map((id) => ({
      id,
      name: `Model ${id}`,
      thoughtLevels: []
    })),
    ...(provider === "pi" ? { pi } : {}),
    ...overrides
  };
  const setup = vi.fn<LocalAgentApi["setup"]>(async (_, action) =>
    action === "disable"
      ? { ...state, state: "disabled", enabled: false }
      : state
  );
  vi.stubGlobal("window", { deepwrite: { localAgent: { setup } } });
  const current = useLocalAgentSetup(provider);
  if (current.state.value) await current.change("state");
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
  await vi.waitFor(() =>
    expect(
      view.root.find((node) => node.attrs.role === "switch")?.attrs.disabled
    ).toBe(false)
  );
  return { ...view, store, setup, state, pinia };
}

describe.each(["codex", "claude-code", "pi"] as const)(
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

describe("Pi settings", () => {
  it("pages long catalogs without changing the shared new-book default", async () => {
    const initial = { provider: "codex", model: "one" } as const;
    const { root, store } = await mountPanel("pi", initial, {
      models: Array.from({ length: 21 }, (_, i) => ({
        id: `model-${i + 1}`,
        name: `Choice ${i + 1}`,
        thoughtLevels: []
      }))
    });
    expect(root.content).toContain("Choice 20");
    expect(root.content).not.toContain("Choice 21");
    root.button("下一页")!.click();
    await settle();
    expect(root.content).toContain("Choice 21");
    expect(root.content).not.toContain("Choice 20");
    expect(store.generalSettings.defaultExternalAgent).toEqual(initial);
    root.button("设为新书默认")!.click();
    await settle();
    expect(store.generalSettings.defaultExternalAgent).toEqual({
      provider: "pi",
      model: "model-21"
    });
  });

  it("keeps the controls compact and shows the refreshed account and models after reuse", async () => {
    const { root, setup, state } = await mountPanel("pi", null, {
      state: "signed_out",
      models: [],
      pi: { ...pi, providerCount: 0 }
    });
    expect(root.content).toContain("Pi CLI已安装 1.10.0");
    expect(root.content).toContain("pi-subagents已安装 0.91.0");
    expect(root.content).toContain("未登录");
    expect(root.content).not.toMatch(
      /账号额度|复用本机|自动加载当前作品|不注入代理|Claude|重试安装/
    );
    expect(
      root.find((node) => node.attrs["aria-label"] === "系统代理")?.attrs
        .checked
    ).toBe(true);
    const auth = deferred<LocalAgentState>();
    setup.mockReturnValueOnce(auth.promise);
    root.button("复用 Codex 登录")!.click();
    await settle();
    expect(setup).toHaveBeenLastCalledWith("pi", "reuse-codex-auth");
    expect(root.button("正在复用…")!.attrs.disabled).toBe(true);
    expect(root.button("独立登录 ChatGPT")!.attrs.disabled).toBe(true);
    expect(root.content).not.toContain("正在更新");
    auth.resolve({
      ...state,
      state: "ready",
      account: "a***@example.net",
      models: [
        {
          id: "openai-codex/gpt",
          name: "openai-codex / GPT",
          thoughtLevels: []
        }
      ],
      pi: { ...pi, codexAuthReuse: "synced", hasOpenAI: true }
    });
    await vi.waitFor(() => expect(root.content).toContain("a***@example.net"));
    expect(root.content).toContain("使用中");
    expect(root.content).toContain("openai-codex / GPT");
    expect(root.button("复用 Codex 登录")!.attrs.disabled).toBe(false);
    expect(uiMessageItems.value.at(-1)?.content).toBe("已复用 Codex 登录");
  });

  it("requires confirmation before replacing a different sign-in for either route", async () => {
    const { root, setup } = await mountPanel("pi", null, {
      pi: { ...pi, hasOpenAI: true }
    });
    root.button("复用 Codex 登录")!.click();
    expect(uiConfirmRequest.value?.message).toContain(
      "其他服务商的配置不受影响"
    );
    settleUiConfirm("cancel");
    await settle();
    expect(setup).not.toHaveBeenCalledWith("pi", "reuse-codex-auth");
    root.button("独立登录 ChatGPT")!.click();
    expect(uiConfirmRequest.value?.confirmLabel).toBe("确认替换");
    settleUiConfirm("confirm");
    await vi.waitFor(() =>
      expect(setup).toHaveBeenLastCalledWith("pi", "login-chatgpt")
    );
    expect(uiMessageItems.value.at(-1)?.content).toBe("Pi 已登录 ChatGPT");
  });

  it("lets API-key users sign in independently and cancel the browser flow", async () => {
    const { root, setup } = await mountPanel("pi", null, {
      pi: { ...pi, codexAuthReuse: "api_key_only" }
    });
    const cancelled = deferred<void>();
    setup.mockImplementationOnce(async () => {
      await cancelled.promise;
      throw { code: "local_agent.cancelled", message: "Cancelled" };
    });
    expect(root.button("复用 Codex 登录")!.attrs.disabled).toBe(true);
    root.button("独立登录 ChatGPT")!.click();
    await settle();
    expect(root.content).toContain("等待浏览器授权");
    root.button("取消登录")!.click();
    expect(setup).toHaveBeenLastCalledWith("pi", "cancel-login");
    cancelled.resolve();
    await vi.waitFor(() =>
      expect(root.button("独立登录 ChatGPT")?.attrs.disabled).toBe(false)
    );
    expect(uiMessageItems.value).toHaveLength(0);
  });

  it("offers retry only after plugin failure and shows both components updating together", async () => {
    const { root, setup, state } = await mountPanel("pi", null, {
      pi: { ...pi, subagents: { state: "failed" } }
    });
    expect(root.content).toContain("团队模式不可用");
    expect(root.button("设为新书默认")!.attrs.disabled).toBe(false);
    setup.mockResolvedValueOnce({ ...state, pi });
    root.button("重试安装")!.click();
    expect(setup).toHaveBeenLastCalledWith("pi", "install-subagents");
    await vi.waitFor(() => expect(root.button("重试安装")).toBeUndefined());
    const update = deferred<LocalAgentState>();
    setup.mockReturnValueOnce(update.promise);
    root.button("更新 Pi")!.click();
    await settle();
    expect(setup).toHaveBeenLastCalledWith("pi", "update");
    expect(root.content).toContain("正在更新 Pi…");
    expect(root.content).toContain("正在更新 pi-subagents…");
    update.resolve({ ...state, pi, version: "1.11.0" });
    await vi.waitFor(() => expect(root.content).toContain("1.11.0"));
  });

  it("locks settings only during Pi runs and responds to locale changes", async () => {
    const { root, pinia } = await mountPanel("pi");
    locale.value = "en-US";
    const running = ref(true);
    const conversations = useConversationStore(pinia);
    conversations.registerController(
      "book:a",
      "book:a",
      {
        sessionId: ref("test"),
        messages: ref([]),
        externalAgent: ref({ provider: "pi", model: "one" }),
        isBusy: running
      } as unknown as AgentConversationController,
      { applyPreferences: false }
    );
    await settle();
    expect(root.content).toContain("2 providers configured");
    expect(root.content).not.toContain("Account quota");
    for (const button of [
      "Reuse Codex sign-in",
      "Sign in to ChatGPT separately",
      "Set as default for new books",
      "Update Pi"
    ]) {
      expect(root.button(button)?.attrs.disabled, button).toBe(true);
    }
    running.value = false;
    await settle();
    expect(root.button("Reuse Codex sign-in")!.attrs.disabled).toBe(false);
  });

  it("reports authorization errors without displaying raw error text", async () => {
    const { root, setup } = await mountPanel("pi");
    setup.mockRejectedValueOnce({
      code: "local_agent.login",
      message: "private error"
    });
    root.button("独立登录 ChatGPT")!.click();
    await vi.waitFor(() =>
      expect(uiMessageItems.value.at(-1)).toMatchObject({
        kind: "error",
        content: "ChatGPT 登录未完成，请重试。"
      })
    );
    expect(root.content).not.toContain("private error");
  });
});
