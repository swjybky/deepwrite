import { effectScope, shallowRef } from "vue";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ManualRevisionExperienceDocument } from "@deepwrite/contracts/renderer";
import { settleUiConfirm, uiConfirmRequest } from "../ui-confirm";
import { useManualRevisionExperience } from "./useManualRevisionExperience";

const doc = (
  content: string,
  updatedAt = "2026-12-23T00:00:00.000Z"
): ManualRevisionExperienceDocument => ({
  workspace: "short",
  bookId: "book",
  fileName: "manual-revisions/distilled-experience.md",
  exists: true,
  content,
  updatedAt
});
let scope: ReturnType<typeof effectScope>;
beforeEach(() => {
  scope = effectScope();
});
afterEach(() => scope.stop());

function setup() {
  const current = shallowRef<ManualRevisionExperienceDocument | null>(null);
  const write = vi.fn(async (content: string) =>
    doc(content, "2026-12-23T01:00:00.000Z")
  );
  const experience = scope.run(() =>
    useManualRevisionExperience({ doc: () => current.value, write })
  )!;
  return { current, write, experience };
}

it("follows the file until edited, then saves against the version it was based on", async () => {
  const { current, write, experience } = setup();
  current.value = doc("一");
  expect(experience.draft.value).toBe("一");
  experience.draft.value = "一二";
  current.value = doc("别处改过", "2026-12-23T00:30:00.000Z");
  expect(experience.draft.value).toBe("一二");
  expect(await experience.save()).toBe(true);
  expect(write).toHaveBeenCalledWith("一二", "2026-12-23T00:00:00.000Z");
  expect(experience.dirty.value).toBe(false);
});

it("loads other books into the draft only and keeps it when saving conflicts", async () => {
  const { current, write, experience } = setup();
  current.value = doc("本书");
  const sources = [
    { title: "甲", content: "新规则" },
    { title: "乙", content: "本书" }
  ];
  expect(experience.append(sources)).toBe(1);
  expect(experience.draft.value).toContain("# 来自《甲》\n\n新规则");
  expect(write).not.toHaveBeenCalled();
  write.mockRejectedValueOnce(
    Object.assign(new Error(), { code: "manual_revisions.experience_conflict" })
  );
  expect(await experience.save()).toBe(false);
  expect(experience.dirty.value).toBe(true);
});

it("asks before leaving unsaved text", async () => {
  const { current, experience } = setup();
  current.value = doc("本书");
  expect(await experience.leave()).toBe(true);
  experience.draft.value = "改动";
  const stay = experience.leave();
  expect(uiConfirmRequest.value?.danger).toBe(true);
  settleUiConfirm("cancel");
  expect(await stay).toBe(false);
  expect(experience.draft.value).toBe("改动");
  const discard = experience.leave();
  settleUiConfirm("confirm");
  expect(await discard).toBe(true);
  expect(experience.draft.value).toBe("本书");
});

it("replaces draft experience cleanly when overwrite mode is used", () => {
  const { current, experience } = setup();
  current.value = doc("旧经验");
  expect(
    experience.replace([{ title: "新书", content: "# 新经验\n\n- 简洁" }])
  ).toBe(true);
  expect(experience.draft.value).toBe("# 新经验\n\n- 简洁\n");
  expect(experience.dirty.value).toBe(true);
});
