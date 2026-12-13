import { describe, expect, it } from "vitest";
import { settingsSections } from "./settingsCategories";

describe("settings categories", () => {
  it("lists the DW preset switch under experimental features", () => {
    const experimental = settingsSections.find(
      ({ id }) => id === "experimental"
    );
    expect(experimental?.categories.map(({ id }) => id)).toEqual([
      "antigravity",
      "codex",
      "claude-code",
      "dw-preset"
    ]);
    expect(
      experimental?.categories.find(({ id }) => id === "dw-preset")?.label
    ).toBe("DW 预设");
  });
});
