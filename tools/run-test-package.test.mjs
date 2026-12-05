import { describe, expect, it } from "vitest";
import { parseTarget } from "./run-test-package.mjs";

function selected(args) {
  return Object.entries(parseTarget(args))
    .filter(([, enabled]) => enabled)
    .map(([target]) => target);
}

describe("test package target selection", () => {
  it("selects Mac ARM and Windows x64 in one desktop batch", () => {
    expect(selected(["desktop"])).toEqual(["buildMacArm64", "buildWinX64"]);
  });

  it("retains Linux in the all-platform batch", () => {
    expect(selected(["all"])).toEqual([
      "buildLinuxX64",
      "buildMacArm64",
      "buildWinX64"
    ]);
  });

  it.each([
    [["mac", "arm64"], ["buildMacArm64"]],
    [["win", "x64"], ["buildWinX64"]],
    [["win", "arm64"], ["buildWinArm64"]],
    [["linux", "x64"], ["buildLinuxX64"]]
  ])("preserves the requested targets for %j", (args, targets) => {
    expect(selected(args)).toEqual(targets);
  });

  it.each([
    { args: [] },
    { args: ["desktop", "arm64"] },
    { args: ["desktop", "x64"] },
    { args: ["mac", "x64"] },
    { args: ["mac", "all"] },
    { args: ["win", "ia32"] },
    { args: ["win", "arm64", "extra"] },
    { args: ["mac"] },
    { args: ["other"] }
  ])("rejects unsupported target combinations $args", ({ args }) => {
    expect(() => parseTarget(args)).toThrow("Usage:");
  });
});
