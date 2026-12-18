import { createScopedTranslator } from "../i18n";
import type { VirtualDirectoryBookStatus } from "@deepwrite/contracts";
export const vdirT = createScopedTranslator("components.settingsPage.vdir");
export const tones: Record<VirtualDirectoryBookStatus, string> = {
  syncing: "success",
  paused: "muted",
  warning: "warning",
  error: "danger"
};
export type DirectoryAction =
  "start" | "restart" | "stop" | "openDir" | "tree" | "gemini";
