import { describe, expect, it } from "vitest";
import { settingsSections } from "./settingsCategories";

describe("settings categories", () => {
  it("lists virtual directory and the DW preset switch under experimental features", () => {
    const experimental = settingsSections.find(
      ({ id }) => id === "experimental"
    );
    expect(experimental?.categories.map(({ id }) => id)).toEqual([
      "antigravity",
      "codex",
      "claude-code",
      "pi",
      "virtual-directory",
      "dw-preset"
    ]);
    expect(
      experimental?.categories.find(({ id }) => id === "dw-preset")?.label
    ).toBe("DW 预设");
  });
});
