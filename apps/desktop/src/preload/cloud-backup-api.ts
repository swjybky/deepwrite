import { ipcRenderer } from "electron";
import type { DeepWriteApi } from "@deepwrite/contracts";
import { CLOUD_BACKUP_IPC_CHANNEL } from "@deepwrite/contracts/preload";

const invokeCloudBackup = <TResult>(request: unknown): Promise<TResult> =>
  ipcRenderer.invoke(CLOUD_BACKUP_IPC_CHANNEL, request) as Promise<TResult>;

export const cloudBackup: DeepWriteApi["cloudBackup"] = {
  status: () => invokeCloudBackup({ operation: "status" }),
  previewBackup: () => invokeCloudBackup({ operation: "previewBackup" }),
  applyBackup: (previewId) =>
    invokeCloudBackup({ operation: "applyBackup", previewId }),
  previewRestore: (machineKey) =>
    invokeCloudBackup({ operation: "previewRestore", machineKey }),
  applyRestore: (previewId) =>
    invokeCloudBackup({ operation: "applyRestore", previewId })
};
