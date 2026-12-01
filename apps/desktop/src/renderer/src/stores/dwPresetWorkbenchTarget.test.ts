import { describe, expect, it } from "vitest";
import {
  dwPresetWorkbenchTarget,
  openPresetInWorkbench,
  resolveRequestedPreset
} from "./dwPresetWorkbenchTarget";

describe("DW preset workbench target", () => {
  it("opens a preset that is in the library and reports one that is not", () => {
    const library = [{ id: "cold" }, { id: "warm" }];
    expect(resolveRequestedPreset(library, "warm")).toEqual({
      kind: "open",
      id: "warm"
    });
    expect(resolveRequestedPreset(library, "gone")).toEqual({
      kind: "missing"
    });
    expect(resolveRequestedPreset([], "cold")).toEqual({ kind: "missing" });
  });

  it("remembers the requested id until the workbench takes it", () => {
    openPresetInWorkbench("cold");
    expect(dwPresetWorkbenchTarget.value).toBe("cold");
    dwPresetWorkbenchTarget.value = null;
  });
});
