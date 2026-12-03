import { ipcRenderer } from "electron";
import type {
  TextContextMenuApi,
  TextContextMenuEvent
} from "@deepwrite/contracts";
import {
  TEXT_CONTEXT_MENU_COMMAND_CHANNEL,
  TEXT_CONTEXT_MENU_EVENT_CHANNEL
} from "@deepwrite/contracts/preload";

export const textContextMenu: TextContextMenuApi = {
  subscribe(listener) {
    const handler = (_event: Electron.IpcRendererEvent, raw: unknown) => {
      if (
        raw &&
        typeof raw === "object" &&
        (raw as { protocolVersion?: unknown }).protocolVersion === 1 &&
        (raw as { type?: unknown }).type === "textContextMenu.event" &&
        typeof (raw as { payload?: unknown }).payload === "object" &&
        (raw as { payload?: unknown }).payload !== null
      ) {
        listener(raw as TextContextMenuEvent);
      }
    };
    ipcRenderer.on(TEXT_CONTEXT_MENU_EVENT_CHANNEL, handler);
    return () =>
      ipcRenderer.removeListener(TEXT_CONTEXT_MENU_EVENT_CHANNEL, handler);
  },
  reply(command) {
    ipcRenderer.send(TEXT_CONTEXT_MENU_COMMAND_CHANNEL, command);
  }
};
