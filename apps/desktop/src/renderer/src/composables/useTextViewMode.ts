import type {
  EditorToolbarVisibility,
  TextViewMode
} from "@deepwrite/contracts";
import { resolveEffectiveTextViewMode } from "@deepwrite/contracts/renderer";
import { ref } from "vue";

export interface TextViewModeOptions {
  defaultMode(): TextViewMode;
  visibility?(): Pick<EditorToolbarVisibility, "edit" | "preview">;
}

/** Owns the shared default/manual text view-mode behavior for all editors. */
export function useTextViewMode(options: TextViewModeOptions) {
  function resolveMode(mode: TextViewMode, forcePreview = false): TextViewMode {
    if (forcePreview) return "preview";
    return options.visibility
      ? resolveEffectiveTextViewMode(mode, options.visibility())
      : mode;
  }

  const viewMode = ref<TextViewMode>(resolveMode(options.defaultMode()));

  function setViewMode(mode: TextViewMode): void {
    viewMode.value = resolveMode(mode);
  }

  function resetToDefault(forcePreview = false): TextViewMode {
    const mode = resolveMode(options.defaultMode(), forcePreview);
    viewMode.value = mode;
    return mode;
  }

  function reconcileWithVisibility(forcePreview = false): TextViewMode {
    const mode = resolveMode(viewMode.value, forcePreview);
    viewMode.value = mode;
    return mode;
  }

  return {
    reconcileWithVisibility,
    resetToDefault,
    setViewMode,
    viewMode
  };
}
