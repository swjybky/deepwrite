import { afterEach, describe, expect, it, vi } from "vitest";
import { effectScope, ref } from "vue";
import { settleUiConfirm, uiConfirmRequest } from "../ui-confirm";
import {
  hasDetachedDraft,
  prepareChatTransfer,
  prepareDetachedClose,
  selectDetachedTeam,
  useChatTransferGuard,
  useTransientInputGuard,
  useDetachedDraft,
  useDetachedTeamSelection
} from "./useDetachedDraft";

describe("window draft handoff", () => {
  let scope = effectScope();
  afterEach(() => {
    settleUiConfirm("cancel");
    scope.stop();
    scope = effectScope();
  });
  function openDraft(save: () => unknown) {
    const dirty = ref(true);
    const saving = ref(false);
    scope.run(() => {
      useDetachedTeamSelection();
      selectDetachedTeam("team-a");
      useDetachedDraft({
        dirty: () => dirty.value,
        saving: () => saving.value,
        save
      });
    });
    return { dirty, saving };
  }
  async function closeWith(choice: "confirm" | "cancel" | "alternative") {
    const result = prepareDetachedClose();
    expect(prepareDetachedClose()).toBe(result);
    await vi.waitFor(() => expect(uiConfirmRequest.value).not.toBeNull());
    settleUiConfirm(choice);
    return result;
  }

  it("keeps the editor open on cancel or rejected validation and hands off the team on discard", async () => {
    const save = vi.fn();
    openDraft(save);
    expect(hasDetachedDraft()).toBe(true);
    expect(await closeWith("cancel")).toEqual({ allow: false });
    expect(await closeWith("confirm")).toEqual({ allow: false });
    expect(await closeWith("alternative")).toEqual({
      allow: true,
      teamId: "team-a"
    });
    expect(save).toHaveBeenCalledTimes(1);
  });
  it("awaits the parent save and checks the final dirty state", async () => {
    const { dirty, saving } = openDraft(() => {
      saving.value = true;
    });
    const pending = closeWith("confirm");
    await vi.waitFor(() => expect(saving.value).toBe(true));
    dirty.value = false;
    saving.value = false;
    expect(await pending).toEqual({ allow: true, teamId: "team-a" });
    expect(hasDetachedDraft()).toBe(false);
  });
  it("drops stale team and save state after the editor unmounts", async () => {
    const { saving } = openDraft(() => {
      saving.value = true;
    });
    const pending = closeWith("confirm");
    await vi.waitFor(() => expect(saving.value).toBe(true));
    scope.stop();
    expect(await pending).toEqual({ allow: true });
    expect(hasDetachedDraft()).toBe(false);
  });
  it("keeps temporary analysis text until discard is confirmed", async () => {
    let text = "";
    scope.run(() => useTransientInputGuard(() => Boolean(text)));
    expect(await prepareDetachedClose()).toEqual({ allow: true });
    text = "source";
    expect(await closeWith("cancel")).toEqual({ allow: false });
    expect(await closeWith("confirm")).toEqual({ allow: true });
  });
  it("requires an explicit decision to discard attachments", async () => {
    scope.run(() => useChatTransferGuard(() => true));
    const cancel = prepareChatTransfer();
    settleUiConfirm("cancel");
    expect(await cancel).toBe(false);
    const discard = prepareChatTransfer();
    settleUiConfirm("confirm");
    expect(await discard).toBe(true);
    scope.stop();
    expect(await prepareChatTransfer()).toBe(true);
  });
});
