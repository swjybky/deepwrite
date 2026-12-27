import { ipcMain, type BrowserWindow } from "electron";
import { PLAZA_IPC_CHANNEL, PlazaIpcRequestSchema } from "@deepwrite/contracts";
import type { PlazaClient } from "./client";

export function registerPlazaIpc(
  getClient: () => PlazaClient | undefined,
  getMainWindow: (
    event: Electron.IpcMainInvokeEvent
  ) => BrowserWindow | null | undefined
): void {
  ipcMain.handle(
    PLAZA_IPC_CHANNEL,
    async (event, rawRequest: unknown): Promise<unknown> => {
      const mainWindow = getMainWindow(event);
      if (
        !mainWindow ||
        mainWindow.isDestroyed() ||
        event.sender !== mainWindow.webContents
      )
        throw new Error("广场 IPC 请求来源无效。");
      const client = getClient();
      if (!client) throw new Error("广场服务尚未初始化。");
      const { operation, input } = PlazaIpcRequestSchema.parse(rawRequest);
      switch (operation) {
        case "list":
          return client.list(input);
        case "detail":
          return client.detail(input);
        case "publish":
          return client.publish(input);
        case "update":
          return client.update(input);
        case "setEnabled":
          return client.setEnabled(input);
        case "delete":
          return client.delete(input);
        case "like":
          return client.like(input);
        case "rate":
          return client.rate(input);
        case "writingModels":
          return client.writingModels();
        case "writingRanking":
          return client.writingRanking(input);
        case "publications":
          return client.publications(input);
        case "installPreset":
          return client.installPreset(input);
        case "countDownload":
          return client.countDownload(input);
      }
    }
  );
}
