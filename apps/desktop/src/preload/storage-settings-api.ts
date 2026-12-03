import type { StorageSettingsApi } from "@deepwrite/contracts";
import { callCommand, callVoidCommand } from "./command";

export const storageSettings: StorageSettingsApi = {
  get: () => callCommand("storageSettings.get"),
  chooseUserData: () => callCommand("storageSettings.chooseUserData"),
  resetUserData: () => callCommand("storageSettings.resetUserData"),
  resetWorkspaceDirectory: () =>
    callCommand("storageSettings.resetWorkspaceDirectory"),
  openDirectory: (kind) =>
    callVoidCommand("storageSettings.openDirectory", { kind }),
  compactConversations: () =>
    callCommand("storageSettings.compactConversations"),
  releaseConversationBackup: () =>
    callCommand("storageSettings.releaseConversationBackup")
};
