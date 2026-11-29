import { afterEach, describe, expect, it, vi } from "vitest";
import { createPinia } from "pinia";
import { h, nextTick } from "vue";
import { compileClientRender } from "../../../test-utils/vueClientRender.mjs";
import {
  antigravityState,
  deferred,
  fetchedAt,
  model,
  stubAntigravityApi
} from "../composables/antigravity.test-support";
import { useSettingsStore } from "../stores/settingsStore";
import AntigravitySettingsPanel from "./AntigravitySettingsPanel.vue";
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

const Panel = Object.assign({}, AntigravitySettingsPanel, {
  render: compileClientRender(
    new URL("./AntigravitySettingsPanel.vue", import.meta.url)
  )
});
const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
  vi.unstubAllGlobals();
});

function mountSettings(enabled = false) {
  let setVisible: ((value: boolean) => void) | undefined;
  const disconnect = vi.fn();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        setVisible = (isIntersecting) => callback([{ isIntersecting }]);
      }
      observe() {}
      disconnect = disconnect;
    }
  );
  const pinia = createPinia();
  const store = useSettingsStore(pinia);
  store.markLoaded("general", {
    ...store.generalSettings,
    experimentalAntigravity: enabled
  });
  const setEnabled = vi.fn((value: boolean) => {
    store.generalSettings = {
      ...store.generalSettings,
      experimentalAntigravity: value
    };
  });
  const view = mountAntigravityView(
    () => h(Panel, { onUpdateEnabled: setEnabled }),
    pinia
  );
  cleanups.push(view.unmount);
  return {
    ...view,
    setEnabled,
    setVisible: (value: boolean) => setVisible?.(value),
    disconnect
  };
}

describe("Antigravity settings", () => {
  it("hides setup while off and waits for Main before requesting the first catalog once", async () => {
    const off = antigravityState({ enabled: false });
    const { antigravity, publish, unsubscribe } = stubAntigravityApi(off);
    const view = mountSettings();
    await settle();
    expect(antigravity.setupState).toHaveBeenCalledOnce();
    expect(antigravity.catalog).not.toHaveBeenCalled();
    expect(view.root.content).not.toContain("运行环境");
    const toggle = view.root.find((node) => node.attrs.role === "switch")!;
    expect(toggle.attrs.checked).toBe(false);
    (toggle.attrs.onChange as (event: unknown) => void)({
      target: { checked: true }
    });
    await nextTick();
    expect(view.setEnabled).toHaveBeenCalledWith(true);
    expect(toggle.attrs.checked).toBe(true);
    expect(view.root.content).toContain("运行环境");
    expect(antigravity.catalog).not.toHaveBeenCalled();
    publish({ ...off, enabled: true });
    await settle();
    expect(antigravity.catalog).not.toHaveBeenCalled();
    view.setVisible(true);
    await settle();
    expect(antigravity.catalog).toHaveBeenCalledWith({ mode: "auto" });
    view.setVisible(false);
    await nextTick();
    publish({
      ...off,
      enabled: true,
      account: { state: "signed_in", lastLoginAt: fetchedAt }
    });
    view.setVisible(true);
    await settle();
    expect(antigravity.catalog).toHaveBeenCalledOnce();
    cleanups.pop()?.();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(view.disconnect).toHaveBeenCalledOnce();
  });

  it("shows download progress and cancellation separately from the install lock, and routes retries by action", async () => {
    const installed = antigravityState({
      executable: {
        state: "ready",
        source: "local",
        version: "1.5.17",
        supportsLogin: true
      },
      account: { state: "unreachable" },
      catalog: {
        models: [model],
        fetchedAt,
        fetching: false,
        autoAttempted: false
      }
    });
    const { antigravity, publish } = stubAntigravityApi(installed);
    const { root } = mountSettings(true);
    await settle();
    expect(root.content).toContain("本机已有安装");
    expect(root.content).toContain(
      "此程序不由 DeepWrite 管理，DeepWrite 不会更新它。"
    );
    expect(root.content).toContain("无法连接 Google：网络或代理问题");
    expect(root.content).not.toContain("未登录");
    expect(antigravity.catalog).not.toHaveBeenCalled();

    const download = deferred<typeof installed>();
    antigravity.download.mockReturnValueOnce(download.promise);
    root.button("在 DeepWrite 中安装")!.click();
    expect(antigravity.download).toHaveBeenCalledOnce();
    publish({
      ...installed,
      install: {
        state: "downloading",
        version: "1.5.20",
        receivedBytes: 42,
        totalBytes: 100
      }
    });
    await nextTick();
    expect(root.find((node) => node.tag === "progress")?.attrs.value).toBe(42);
    expect(root.content).toContain("42%");
    root.button("取消")!.click();
    expect(antigravity.cancelDownload).toHaveBeenCalledOnce();
    download.resolve(installed);
    await settle();

    publish({
      ...installed,
      runActive: true,
      install: { state: "downloaded", version: "1.5.20" }
    });
    await nextTick();
    expect(root.button("安装")?.attrs.disabled).toBe(true);
    expect(root.content).toContain("结束后再安装");
    publish({
      ...installed,
      install: {
        state: "failed",
        version: "1.5.20",
        retry: "install",
        error: "verify"
      }
    });
    await nextTick();
    root.button("重试安装")!.click();
    expect(antigravity.install).toHaveBeenCalledOnce();
    expect(antigravity.download).toHaveBeenCalledOnce();
    await settle();
    publish({
      ...installed,
      install: { state: "failed", retry: "download", error: "checksum" }
    });
    await nextTick();
    root.button("重新下载")!.click();
    expect(antigravity.download).toHaveBeenCalledTimes(2);
    expect(antigravity.install).toHaveBeenCalledOnce();
  });
});
