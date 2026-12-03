import { ipcRenderer } from "electron";
import type { SyncRequest, SyncResponse } from "@deepwrite/contracts";
import {
  createEnvelope,
  DEVICE_SYNC_IPC_CHANNEL,
  syncErrorMessage
} from "@deepwrite/contracts/preload";
import { browserId } from "./invoke";

type DeviceSyncReply =
  { ok: true; value: SyncResponse } | { ok: false; message: string };

export const deviceSync = {
  async request(request: SyncRequest): Promise<SyncResponse> {
    try {
      const id = browserId("cmd_device_sync");
      const envelope = createEnvelope("deviceSync.request", request, {
        id,
        correlationId: id
      });
      const reply = (await ipcRenderer.invoke(
        DEVICE_SYNC_IPC_CHANNEL,
        envelope
      )) as DeviceSyncReply | null | undefined;
      if (
        !reply ||
        typeof reply !== "object" ||
        typeof reply.ok !== "boolean"
      ) {
        throw new Error(syncErrorMessage(undefined));
      }
      if (!reply.ok) {
        throw new Error(
          syncErrorMessage(
            new Error(typeof reply.message === "string" ? reply.message : "")
          )
        );
      }
      return reply.value;
    } catch (error) {
      throw new Error(syncErrorMessage(error));
    }
  }
};
