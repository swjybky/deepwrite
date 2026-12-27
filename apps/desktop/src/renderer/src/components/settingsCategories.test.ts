import { describe, expect, it } from "vitest";
import { settingsSections } from "./settingsCategories";

describe("settings categories", () => {
  it("lists only external agents and the virtual directory under experimental features", () => {
    const experimental = settingsSections.find(
      ({ id }) => id === "experimental"
    );
    expect(experimental?.categories.map(({ id }) => id)).toEqual([
      "antigravity",
      "codex",
      "claude-code",
      "pi",
      "virtual-directory"
    ]);
  });
});
