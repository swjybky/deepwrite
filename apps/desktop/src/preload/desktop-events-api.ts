import { detachedWindow } from "./detached-window-api";
import { ipcRenderer } from "electron";
import type { SystemEventEnvelope } from "@deepwrite/contracts";
import { IPC_EVENT_CHANNEL } from "@deepwrite/contracts/preload";
import { windowFrame } from "./window-frame-api";

export const desktopEvents = {
  windowFrame,
  detachedWindow,
  events: {
    subscribe(listener: (event: SystemEventEnvelope) => void): () => void {
      const handler = (
        _event: Electron.IpcRendererEvent,
        rawEvent: unknown
      ): void => {
        if (
          !rawEvent ||
          typeof rawEvent !== "object" ||
          typeof (rawEvent as { type?: unknown }).type !== "string"
        ) {
          console.warn("DeepWrite discarded an invalid desktop event.");
          return;
        }
        listener(rawEvent as SystemEventEnvelope);
      };
      ipcRenderer.on(IPC_EVENT_CHANNEL, handler);
      return () => ipcRenderer.removeListener(IPC_EVENT_CHANNEL, handler);
    }
  }
};
