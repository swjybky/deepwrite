import { afterEach, describe, expect, it, vi } from "vitest";
import { h, nextTick, ref } from "vue";
import type { AntigravityLoginStartResult } from "@deepwrite/contracts";
import { compileClientRender } from "../../../test-utils/vueClientRender.mjs";
import {
  antigravityState,
  deferred,
  stubAntigravityApi
} from "../composables/antigravity.test-support";
import { uiMessage } from "../ui-feedback";
import AntigravityLoginDialog from "./AntigravityLoginDialog.vue";
import { mountAntigravityView, settle } from "./antigravityView.test-support";

const Dialog = Object.assign({}, AntigravityLoginDialog, {
  render: compileClientRender(
    new URL("./AntigravityLoginDialog.vue", import.meta.url)
  )
});
const loginId = "6129d2cb-0c76-4773-809f-beae17a33267";
const result = {
  loginId,
  needsCode: true,
  url: "https://example.invalid/google-login"
};
const sampleInput = "not-a-real-authorization-code";

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mountDialog() {
  const open = ref(true);
  const closed = vi.fn(() => {
    open.value = false;
  });
  const { body, focusBefore, unmount } = mountAntigravityView(() =>
    open.value ? h(Dialog, { onClose: closed }) : null
  );
  cleanups.push(unmount);
  const button = (text: string) => body.button(text)!;
  const input = () => body.find((node) => node.tag === "input");
  return { body, closed, open, button, input, focusBefore };
}

const waiting = () =>
  antigravityState({
    loginActive: true,
    login: { id: loginId, phase: "waiting" }
  });

describe("Antigravity Google login dialog", () => {
  it("clears the local code immediately on submit and awaits the final event to close", async () => {
    const { antigravity, publish, localStorage, unsubscribe } =
      stubAntigravityApi();
    const success = vi.spyOn(uiMessage, "success").mockReturnValue(-1);
    antigravity.login.start.mockResolvedValue(result);
    const submit = deferred<ReturnType<typeof antigravityState>>();
    antigravity.login.submit.mockReturnValue(submit.promise);
    const dialog = mountDialog();
    await settle();
    expect(dialog.body.content).toContain("终端里的 agy 也会使用这个账号");
    const input = dialog.input()!;
    expect(input.attrs.type).toBe("password");
    input.input(sampleInput);
    await nextTick();
    dialog.button("验证").click();
    expect(input.value).toBe("");
    expect(antigravity.login.submit).toHaveBeenCalledWith({
      loginId,
      code: sampleInput
    });

    const verifying = antigravityState({
      loginActive: true,
      login: { id: loginId, phase: "verifying" }
    });
    publish(verifying);
    submit.resolve(verifying);
    await settle();
    expect(dialog.input()).toBeUndefined();
    expect(dialog.closed).not.toHaveBeenCalled();
    expect(dialog.body.content).toContain("正在验证 Google 登录");
    publish(antigravityState({ account: { state: "signed_in" } }));
    await settle();
    expect(dialog.closed).toHaveBeenCalledOnce();
    expect(success).toHaveBeenCalledWith("已登录 Google");
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });

  it("clears invalid and cancelled input without showing the server message, and reopens empty", async () => {
    const { antigravity } = stubAntigravityApi(waiting());
    const warning = vi.spyOn(uiMessage, "warning").mockReturnValue(-1);
    antigravity.login.start.mockResolvedValue(result);
    antigravity.login.submit.mockRejectedValue({
      code: "antigravity.login_invalid_code",
      message: sampleInput
    });
    const dialog = mountDialog();
    await settle();
    const input = dialog.input()!;
    input.input(sampleInput);
    await nextTick();
    dialog.button("验证").click();
    await settle();
    expect(input.value).toBe("");
    expect(warning).toHaveBeenCalledWith(
      "请粘贴 Antigravity 页面上的授权码或完整地址。"
    );
    expect(dialog.body.content).not.toContain(sampleInput);
    input.input(sampleInput);
    await nextTick();
    dialog.button("取消").click();
    await settle();
    expect(input.value).toBe("");
    expect(antigravity.login.cancel).toHaveBeenCalledWith({ loginId });
    expect(dialog.focusBefore.focus).toHaveBeenCalled();
    dialog.open.value = true;
    await settle();
    await settle();
    expect(dialog.input()?.value).toBe("");
  });

  it("cancels a start before its response when the event publishes the login ID", async () => {
    const { antigravity, publish, unsubscribe } = stubAntigravityApi();
    const pending = deferred<AntigravityLoginStartResult>();
    antigravity.login.start.mockReturnValue(pending.promise);
    const dialog = mountDialog();
    expect(dialog.body.content).toContain("正在启动 Google 登录");
    dialog.button("取消").click();
    await nextTick();
    expect(dialog.closed).toHaveBeenCalledOnce();
    expect(antigravity.login.cancel).not.toHaveBeenCalled();
    publish(
      antigravityState({
        loginActive: true,
        login: { id: loginId, phase: "starting" }
      })
    );
    expect(antigravity.login.cancel).toHaveBeenCalledWith({ loginId });
    pending.resolve(result);
    await settle();
    expect(antigravity.login.cancel).toHaveBeenCalledOnce();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("does not render a code field for loopback and restarts after a subscription error", async () => {
    const { antigravity, publish } = stubAntigravityApi();
    antigravity.login.start.mockResolvedValue({ ...result, needsCode: false });
    const dialog = mountDialog();
    await settle();
    expect(dialog.body.content).toContain("等待浏览器完成");
    expect(dialog.input()).toBeUndefined();
    publish(
      antigravityState({
        login: { id: loginId, phase: "failed", error: "subscription_required" }
      })
    );
    await nextTick();
    expect(dialog.body.content).toContain("没有可用的 Antigravity 订阅");
    dialog.button("重新开始").click();
    await settle();
    expect(antigravity.login.start).toHaveBeenCalledTimes(2);
    expect(dialog.body.content).toContain("等待浏览器完成");
  });
});
