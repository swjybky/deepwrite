import type {
  AppearanceCustomFontId,
  AppearanceFontCatalogSnapshot,
  AppearanceFontInstallResult,
  AppearanceFontRemoveResult,
  AppearanceSettings,
  AppearanceSettingsSnapshot,
  DeepWriteApi
} from "@deepwrite/contracts";
import { callCommand } from "./command";

export function listAppearance(): Promise<AppearanceSettingsSnapshot> {
  return callCommand<AppearanceSettingsSnapshot>("appearance.list");
}

export function saveAppearance(
  settings: AppearanceSettings,
  options?: { captureCurrentWindowSize?: boolean }
): Promise<AppearanceSettingsSnapshot> {
  return callCommand<AppearanceSettingsSnapshot>("appearance.save", {
    ...settings,
    ...(options?.captureCurrentWindowSize !== undefined
      ? { captureCurrentWindowSize: options.captureCurrentWindowSize }
      : {})
  });
}

export function listAppearanceFonts(): Promise<AppearanceFontCatalogSnapshot> {
  return callCommand<AppearanceFontCatalogSnapshot>("appearance.fonts.list");
}

export function installAppearanceFonts(): Promise<AppearanceFontInstallResult> {
  return callCommand<AppearanceFontInstallResult>("appearance.fonts.install");
}

export function removeAppearanceFont(
  id: AppearanceCustomFontId
): Promise<AppearanceFontRemoveResult> {
  return callCommand<AppearanceFontRemoveResult>("appearance.fonts.remove", {
    id
  });
}

export const appearance: DeepWriteApi["appearance"] = {
  list: listAppearance,
  save: saveAppearance,
  fonts: {
    list: listAppearanceFonts,
    install: installAppearanceFonts,
    remove: removeAppearanceFont
  }
};
