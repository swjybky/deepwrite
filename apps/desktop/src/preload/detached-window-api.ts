import { ipcRenderer } from "electron";
import type { DetachedEvent, DetachedWindowApi } from "@deepwrite/contracts";
import {
  DETACHED_COMMAND_CHANNEL,
  DETACHED_EVENT_CHANNEL
} from "@deepwrite/contracts/preload";

export const detachedWindow: DetachedWindowApi = {
  list: () => ipcRenderer.invoke(DETACHED_COMMAND_CHANNEL, { type: "list" }),
  command: (command) => ipcRenderer.invoke(DETACHED_COMMAND_CHANNEL, command),
  subscribe(listener) {
    const receive = (_event: Electron.IpcRendererEvent, event: DetachedEvent) =>
      listener(event);
    ipcRenderer.on(DETACHED_EVENT_CHANNEL, receive);
    return () => ipcRenderer.removeListener(DETACHED_EVENT_CHANNEL, receive);
  }
};
