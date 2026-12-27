import {
  RANK_RADAR_IPC_CHANNEL,
  RankRadarIpcRequestSchema,
  type RankRadarIpcRequest
} from "@deepwrite/contracts";
import { ipcMain, type BrowserWindow } from "electron";
import type { RankRadarService } from "./service";

export function registerRankRadarIpc(
  getService: () => RankRadarService | undefined,
  getMainWindow: (
    event: Electron.IpcMainInvokeEvent
  ) => BrowserWindow | null | undefined
): void {
  ipcMain.handle(
    RANK_RADAR_IPC_CHANNEL,
    async (event, rawRequest: unknown): Promise<unknown> => {
      const mainWindow = getMainWindow(event);
      if (
        !mainWindow ||
        mainWindow.isDestroyed() ||
        event.sender !== mainWindow.webContents
      ) {
        throw new Error("风向标 IPC 请求来源无效。");
      }
      const service = getService();
      if (!service) throw new Error("风向标服务尚未初始化。");
      return dispatchRankRadar(
        service,
        RankRadarIpcRequestSchema.parse(rawRequest)
      );
    }
  );
}

async function dispatchRankRadar(
  service: RankRadarService,
  request: RankRadarIpcRequest
): Promise<unknown> {
  switch (request.operation) {
    case "open":
      return service.open(request.platform);
    case "status":
      return service.status(request.platform);
    case "refresh":
      return service.refresh(request.platform, request.scope);
    case "board":
      return service.store.board(request.target);
    case "books":
      return service.store.books(request.target);
    case "cover":
      return service.cover(request.target);
  }
}
