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

vi.mock("./AgentQuotaGroup.vue", async (importOriginal) => {
  const { default: component } =
    await importOriginal<typeof import("./AgentQuotaGroup.vue")>();
  return {
    default: Object.assign({}, component, {
      render: compileClientRender(
        new URL("./AgentQuotaGroup.vue", import.meta.url)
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

function mountSettings(enabled = false, useSystemProxy = true) {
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
    experimentalAntigravity: enabled,
    experimentalAntigravitySystemProxy: useSystemProxy
  });
  const setEnabled = vi.fn((value: boolean) => {
    store.generalSettings = {
      ...store.generalSettings,
      experimentalAntigravity: value
    };
  });
  const setUseSystemProxy = vi.fn((value: boolean) => {
    store.generalSettings = {
      ...store.generalSettings,
      experimentalAntigravitySystemProxy: value
    };
  });
  const view = mountAntigravityView(
    () =>
      h(Panel, {
        onUpdateEnabled: setEnabled,
        onUpdateUseSystemProxy: setUseSystemProxy
      }),
    pinia
  );
  cleanups.push(view.unmount);
  return {
    ...view,
    setEnabled,
    setUseSystemProxy,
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
      "已默认使用本机 Antigravity CLI。更新按钮会直接更新这个关联程序。"
    );
    expect(root.content).toContain("无法连接 Google：网络或代理问题");
    expect(root.content).not.toContain("未登录");
    expect(antigravity.catalog).not.toHaveBeenCalled();

    expect(root.content).toContain("已默认使用本机 Antigravity CLI");
    expect(root.button("在 DeepWrite 中安装")).toBeUndefined();
    root.button("更新版本")!.click();
    expect(antigravity.updateLocal).toHaveBeenCalledOnce();
    expect(antigravity.download).not.toHaveBeenCalled();

    const missing = { ...installed, executable: { state: "missing" as const } };
    publish(missing);
    await nextTick();
    const download = deferred<typeof installed>();
    antigravity.download.mockReturnValueOnce(download.promise);
    root.button("下载")!.click();
    expect(antigravity.download).toHaveBeenCalledOnce();
    publish({
      ...missing,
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
    download.resolve(missing);
    await settle();

    publish({
      ...missing,
      runActive: true,
      install: { state: "downloaded", version: "1.5.20" }
    });
    await nextTick();
    expect(root.button("安装")?.attrs.disabled).toBe(true);
    expect(root.content).toContain("结束后再安装");
    publish({
      ...missing,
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
      ...missing,
      install: { state: "failed", retry: "download", error: "checksum" }
    });
    await nextTick();
    root.button("重新下载")!.click();
    expect(antigravity.download).toHaveBeenCalledTimes(2);
    expect(antigravity.install).toHaveBeenCalledOnce();
  });

  it("auto-loads account quota, renders groups/buckets cleanly, refreshes manually, and preserves previous data on failure", async () => {
    const initialUsage = {
      state: "ready" as const,
      fetchedAt,
      groups: [
        {
          name: "Gemini Models",
          description:
            "Models within this group: Gemini 4 Neon, Gemini 4 Carbon",
          buckets: [
            {
              id: "gemini-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remainingFraction: 0.652,
              resetAt: "2026-12-08T06:06:31.000Z"
            },
            {
              id: "gemini-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remainingFraction: 1
            }
          ]
        }
      ]
    };
    const { antigravity } = stubAntigravityApi(antigravityState());
    antigravity.usage.mockResolvedValueOnce(initialUsage);

    const { root } = mountSettings(true);
    await settle();

    expect(antigravity.usage).toHaveBeenCalledOnce();
    expect(root.content).toContain("账号额度");
    expect(root.content).toContain("Gemini Models");
    expect(root.content).toContain("包含模型：Gemini 4 Neon, Gemini 4 Carbon");
    expect(root.content).toContain("每周剩余额度");
    expect(root.content).toContain("65%");
    expect(root.content).toContain("5 小时剩余额度");
    expect(root.content).toContain("100%");
    expect(root.content).toContain("当前满额，尚未开始周期");
    expect(root.content).not.toContain("1970");

    // Manual refresh fails with timeout -> shows kept message while preserving groups.
    const pendingRefresh = deferred<
      | { state: "ready"; fetchedAt: string; groups: [] }
      | { state: "failed"; reason: "timeout" }
    >();
    antigravity.usage.mockReturnValueOnce(pendingRefresh.promise);
    root.button("刷新额度")!.click();
    await nextTick();
    expect(root.content).toContain("正在获取额度…");
    pendingRefresh.resolve({ state: "failed", reason: "timeout" });
    await settle();

    expect(antigravity.usage).toHaveBeenCalledTimes(2);
    expect(root.content).toContain("获取额度超时，请稍后重试");
    expect(root.content).toContain("以下为");
    expect(root.content).toContain("Gemini Models");
    expect(root.content).toContain("65%");
  });

  it("shows localized sign_in_required failure when initial quota fetch fails", async () => {
    const { antigravity } = stubAntigravityApi(antigravityState());
    antigravity.usage.mockResolvedValueOnce({
      state: "failed",
      reason: "sign_in_required"
    });

    const { root } = mountSettings(true);
    await settle();

    expect(antigravity.usage).toHaveBeenCalledOnce();
    expect(root.content).toContain(
      "获取额度失败：尚未登录 Antigravity，请先登录 Google 账号。"
    );
  });

  it("renders the system proxy switch enabled by default and emits updates when toggled", async () => {
    stubAntigravityApi(antigravityState());
    const view = mountSettings(true);
    await settle();

    expect(view.root.content).toContain("系统代理");
    const proxySwitch = view.root.find(
      (node) =>
        node.attrs.role === "switch" && node.attrs["aria-label"] === "系统代理"
    )!;
    expect(proxySwitch).toBeTruthy();
    expect(proxySwitch.attrs.checked).toBe(true);

    (proxySwitch.attrs.onChange as (event: unknown) => void)({
      target: { checked: false }
    });
    await nextTick();
    expect(view.setUseSystemProxy).toHaveBeenCalledWith(false);
    expect(proxySwitch.attrs.checked).toBe(false);
  });

  it("displays the Google email when signed in with an email and degrades cleanly when missing or signed out", async () => {
    const signedInWithEmail = antigravityState({
      account: {
        state: "signed_in",
        lastVerifiedAt: fetchedAt,
        email: "writer@example.com"
      }
    });
    const { publish } = stubAntigravityApi(signedInWithEmail);
    const { root } = mountSettings(true);
    await settle();

    const emailNode = root.find(
      (node) => node.attrs.class === "antigravity-account-email"
    );
    expect(emailNode?.content).toBe("当前邮箱：writer@example.com");
    expect(emailNode?.attrs.title).toBe("writer@example.com");
    expect(root.button("检测")).toBeTruthy();
    expect(root.button("重新登录")).toBeTruthy();

    // Checking state suppresses email display while verification is running.
    publish(
      antigravityState({
        account: {
          state: "checking",
          lastVerifiedAt: fetchedAt,
          email: "writer@example.com"
        }
      })
    );
    await nextTick();
    expect(
      root.find((node) => node.attrs.class === "antigravity-account-email")
    ).toBeUndefined();
    expect(root.content).not.toContain("writer@example.com");

    // Signed in without email degrades gracefully while keeping check and relogin actions.
    publish(
      antigravityState({
        account: {
          state: "signed_in",
          lastVerifiedAt: fetchedAt
        }
      })
    );
    await nextTick();
    expect(
      root.find((node) => node.attrs.class === "antigravity-account-email")
    ).toBeUndefined();
    expect(root.content).not.toContain("当前邮箱");
    expect(root.button("检测")).toBeTruthy();
    expect(root.button("重新登录")).toBeTruthy();

    // Signed out hides email and shows login button.
    publish(
      antigravityState({
        account: {
          state: "signed_out"
        }
      })
    );
    await nextTick();
    expect(
      root.find((node) => node.attrs.class === "antigravity-account-email")
    ).toBeUndefined();
    expect(root.content).toContain("未登录");
    expect(root.button("登录 Google")).toBeTruthy();
  });

  it("retries uncached model list automatically in settings after a network failure on view or online recovery", async () => {
    const offlineFailed = antigravityState({
      catalog: {
        models: [],
        fetching: false,
        autoAttempted: true,
        lastRefreshError: { reason: "network", at: fetchedAt }
      }
    });
    const { antigravity, windowTarget } = stubAntigravityApi(offlineFailed);
    const view = mountSettings(true);
    await settle();

    view.setVisible(true);
    await settle();
    expect(antigravity.catalog).toHaveBeenCalledWith({ mode: "auto" });
    expect(antigravity.catalog).toHaveBeenCalledTimes(1);

    // Still uncached with network error -> online event triggers another auto retry.
    const recovered = antigravityState({
      catalog: {
        models: [model],
        fetchedAt,
        fetching: false,
        autoAttempted: true
      }
    });
    antigravity.catalog.mockResolvedValueOnce(recovered);
    windowTarget.dispatchEvent(new Event("online"));
    await settle();
    expect(antigravity.catalog).toHaveBeenCalledTimes(2);
    expect(view.root.content).toContain("1 个");
  });
});
