import { afterEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";
import { useAntigravityPicker } from "./antigravityPickerContext";
import {
  antigravityState,
  deferred,
  fetchedAt,
  model,
  stubAntigravityApi
} from "./antigravity.test-support";
import { useAgentConversation } from "./useAgentConversation";
import { antigravityTime } from "./antigravityLabels";
import { uiMessage } from "../ui-feedback";

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function pickerHarness(
  featureEnabled = false,
  mode: "short" | "script" | "long" = "short"
) {
  const workId = ref<string | undefined>(
    mode === "long" ? "longbook_a" : mode === "script" ? "script-a" : "work-a"
  );
  const preference = ref(featureEnabled);
  const conversation = useAgentConversation({ api: () => undefined });
  const goLogin = vi.fn();
  const scope = effectScope();
  const picker = scope.run(() =>
    useAntigravityPicker(
      () => workId.value,
      () => conversation,
      () => preference.value,
      goLogin,
      () =>
        mode === "long" ? "long" : mode === "script" ? "script" : undefined
    )
  )!;
  cleanups.push(conversation.dispose, () => scope.stop());
  return { picker, conversation, preference, workId, goLogin, scope };
}

const ready = antigravityState({
  catalog: { models: [model], fetchedAt, fetching: false, autoAttempted: false }
});

describe("Antigravity picker catalog", () => {
  it("does not load while off and reads on enable and session changes, not on selection changes", async () => {
    const { antigravity, unsubscribe } = stubAntigravityApi(ready);
    const { picker, preference, workId, conversation, scope } = pickerHarness();

    expect(picker.enabled.value).toBe(false);
    await picker.load("auto");
    expect(antigravity.catalog).not.toHaveBeenCalled();
    expect(antigravity.onSetupChanged).not.toHaveBeenCalled();
    conversation.selectExternalAgent({
      provider: "antigravity",
      model: model.id
    });
    expect(picker.selection.value?.model).toBe(model.id);
    expect(picker.modelOptions.value).toEqual([]);

    preference.value = true;
    await nextTick();
    await nextTick();
    expect(antigravity.catalog.mock.calls).toEqual([[{ mode: "read" }]]);
    expect(picker.modelOptions.value[0]?.label).toBe(model.name);
    conversation.selectExternalAgent(undefined);
    await nextTick();
    expect(antigravity.catalog).toHaveBeenCalledOnce();

    conversation.newConversation();
    await nextTick();
    expect(antigravity.catalog).toHaveBeenLastCalledWith({ mode: "read" });
    expect(antigravity.catalog).toHaveBeenCalledTimes(2);
    workId.value = undefined;
    await nextTick();
    expect(picker.enabled.value).toBe(false);
    expect(antigravity.catalog).toHaveBeenCalledTimes(2);
    scope.stop();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("prepares the selected long work with its current agent", async () => {
    const { antigravity } = stubAntigravityApi(ready);
    const { picker, conversation } = pickerHarness(true, "long");
    await picker.load("auto");
    await picker.select(`antigravity:${model.id}`);
    expect(antigravity.prepareWork).toHaveBeenCalledExactlyOnceWith(
      "longbook_a",
      "long"
    );
    expect(conversation.externalAgent.value).toEqual({
      provider: "antigravity",
      model: model.id
    });
  });

  it("prepares the selected script work with script workType", async () => {
    const { antigravity } = stubAntigravityApi(ready);
    const { picker, conversation } = pickerHarness(true, "script");
    await picker.load("auto");
    await picker.select(`antigravity:${model.id}`);
    expect(antigravity.prepareWork).toHaveBeenCalledExactlyOnceWith(
      "script-a",
      "script"
    );
    expect(conversation.externalAgent.value).toEqual({
      provider: "antigravity",
      model: model.id
    });
  });

  it("requests auto on menu opens, then refreshes explicitly and keeps old models selectable on failure", async () => {
    const { antigravity, publish } = stubAntigravityApi(ready);
    const error = vi.spyOn(uiMessage, "error").mockReturnValue(-1);
    const { picker } = pickerHarness(true);
    await picker.load("auto");
    expect(antigravity.catalog.mock.calls).toEqual([
      [{ mode: "read" }],
      [{ mode: "auto" }]
    ]);
    const refresh = deferred<typeof ready>();
    antigravity.catalog.mockImplementationOnce(() => refresh.promise);
    const pending = picker.load("refresh");
    void picker.load("refresh");
    expect(antigravity.catalog).toHaveBeenLastCalledWith({ mode: "refresh" });
    expect(antigravity.catalog).toHaveBeenCalledTimes(3);
    expect(picker.loading.value).toBe(true);
    expect(picker.modelOptions.value[0]?.disabled).toBeUndefined();

    const failed = {
      ...ready,
      catalog: {
        ...ready.catalog,
        notice: "version_changed" as const,
        lastRefreshError: { reason: "network" as const, at: fetchedAt }
      }
    };
    publish(failed);
    refresh.resolve(failed);
    await pending;
    expect(error).toHaveBeenCalledWith(
      `刷新失败：网络或代理问题，继续使用 ${antigravityTime(fetchedAt)} 的列表。`
    );
    expect(picker.modelOptions.value[0]?.label).toBe(model.name);
    expect(picker.loading.value).toBe(false);
    expect(picker.notice.value).toContain("模型列表可能已变化");
  });

  it("keeps a failed first pull visible and ignores a read older than a pushed login result", async () => {
    const failed = antigravityState({
      account: { state: "signed_out" },
      catalog: {
        models: [],
        fetching: false,
        autoAttempted: true,
        lastRefreshError: { reason: "sign_in_required", at: fetchedAt }
      }
    });
    const { antigravity, publish } = stubAntigravityApi(failed);
    const read = deferred<typeof failed>();
    antigravity.catalog.mockImplementationOnce(() => read.promise);
    const { picker } = pickerHarness(true);
    publish(failed);
    expect(picker.showLogin.value).toBe(true);
    expect(picker.modelOptions.value[0]).toMatchObject({
      disabled: true,
      label: "未登录 Google，无法获取模型"
    });
    publish({
      ...failed,
      account: { state: "signed_in", lastLoginAt: fetchedAt }
    });
    read.resolve(failed);
    await Promise.resolve();
    expect(picker.showLogin.value).toBe(false);
    expect(picker.modelOptions.value[0]?.label).toBe(
      "已登录。点「刷新」获取模型列表。"
    );
    expect(antigravity.catalog).toHaveBeenCalledOnce();
  });
});
