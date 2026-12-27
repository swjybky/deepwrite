import { describe, expect, it } from "vitest";
import { searchSettingsTarget, settingsSections } from "./settingsCategories";

const categories = settingsSections.flatMap(({ categories }) => [
  ...categories
]);

describe("settings categories", () => {
  it("groups external providers under models, leaving only Gemini APP in experiments", () => {
    const ids = (section: string) =>
      settingsSections
        .find(({ id }) => id === section)
        ?.categories.map(({ id }) => id);
    expect(ids("experimental")).toEqual(["virtual-directory"]);
    expect(ids("models-and-usage")).toEqual([
      "usage",
      "free-models",
      "custom-models",
      "external-providers",
      "site-official-models"
    ]);
  });

  it.each([
    [" Codex ", "codex"],
    ["Anthropic", "claude-code"],
    ["pi-subagents", "pi"],
    ["反重力", "antigravity"]
  ])("opens the matching provider for %s", (query, tab) => {
    const matches = categories
      .map((category) => searchSettingsTarget(category, query))
      .filter(Boolean);
    expect(matches).toContainEqual({ category: "external-providers", tab });
  });

  it.each([
    ["JEV", "llm"],
    ["麦克风", "asr"],
    ["语音模型", "asr"],
    ["音色", "tts"],
    ["TTS", "tts"],
    ["封面", "image"],
    ["图片模型", "image"]
  ])("opens the matching custom tab for %s", (query, tab) => {
    const page = categories.find(({ id }) => id === "custom-models")!;
    expect(searchSettingsTarget(page, query)).toEqual({
      category: page.id,
      tab
    });
  });

  it("does not override the last tab when browsing without a search", () => {
    const page = categories.find(({ id }) => id === "external-providers")!;
    expect(searchSettingsTarget(page, " ")).toEqual({ category: page.id });
    expect(searchSettingsTarget(page, "nonexistent")).toBeUndefined();
  });
});
