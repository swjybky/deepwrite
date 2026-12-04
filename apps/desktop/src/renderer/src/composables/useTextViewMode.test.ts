import type { TextViewMode } from "@deepwrite/contracts";
import { describe, expect, it } from "vitest";
import { useTextViewMode } from "./useTextViewMode";

describe("useTextViewMode", () => {
  it("uses the configured default while allowing a manual override", () => {
    let defaultMode: TextViewMode = "preview";
    const controller = useTextViewMode({ defaultMode: () => defaultMode });

    expect(controller.viewMode.value).toBe("preview");
    controller.setViewMode("edit");
    expect(controller.viewMode.value).toBe("edit");

    controller.resetToDefault();
    expect(controller.viewMode.value).toBe("preview");
    defaultMode = "edit";
    controller.resetToDefault();
    expect(controller.viewMode.value).toBe("edit");
  });

  it("forces preview for read-only long-form documents", () => {
    const controller = useTextViewMode({ defaultMode: () => "edit" });

    expect(controller.resetToDefault(true)).toBe("preview");
    expect(controller.viewMode.value).toBe("preview");
  });

  it("reconciles initial, manual, reset, and visibility-changed modes with toolbar visibility", () => {
    let visibility = { edit: false, preview: true };
    const controller = useTextViewMode({
      defaultMode: () => "edit",
      visibility: () => visibility
    });

    expect(controller.viewMode.value).toBe("preview");
    controller.setViewMode("edit");
    expect(controller.viewMode.value).toBe("preview");
    expect(controller.resetToDefault()).toBe("preview");

    visibility = { edit: true, preview: false };
    expect(controller.reconcileWithVisibility()).toBe("edit");
    expect(controller.viewMode.value).toBe("edit");
    controller.setViewMode("preview");
    expect(controller.viewMode.value).toBe("edit");

    // Read-only files stay in preview even when the preview button is hidden
    expect(controller.reconcileWithVisibility(true)).toBe("preview");
    expect(controller.viewMode.value).toBe("preview");
    expect(controller.resetToDefault(true)).toBe("preview");
    expect(controller.viewMode.value).toBe("preview");
  });
});
