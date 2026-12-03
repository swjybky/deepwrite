import { ipcRenderer } from "electron";
import type { WindowFrameApi, WindowFrameState } from "@deepwrite/contracts";
import {
  createEnvelope,
  WINDOW_FRAME_COMMAND_CHANNEL,
  WINDOW_FRAME_EVENT_CHANNEL
} from "@deepwrite/contracts/preload";
import { browserId } from "./invoke";

export const windowFrame: WindowFrameApi = {
  async command(action) {
    const command = createEnvelope(
      "windowFrame.command",
      { action },
      { id: browserId("cmd_window") }
    );
    const event = (await ipcRenderer.invoke(
      WINDOW_FRAME_COMMAND_CHANNEL,
      command
    )) as { payload: WindowFrameState };
    return event.payload;
  },
  subscribe(listener) {
    const handler = (_event: Electron.IpcRendererEvent, raw: unknown) => {
      if (
        raw &&
        typeof raw === "object" &&
        (raw as { type?: unknown }).type === "windowFrame.event" &&
        typeof (raw as { payload?: unknown }).payload === "object" &&
        (raw as { payload?: unknown }).payload !== null
      ) {
        listener((raw as { payload: WindowFrameState }).payload);
      }
    };
    ipcRenderer.on(WINDOW_FRAME_EVENT_CHANNEL, handler);
    return () =>
      ipcRenderer.removeListener(WINDOW_FRAME_EVENT_CHANNEL, handler);
  }
};
