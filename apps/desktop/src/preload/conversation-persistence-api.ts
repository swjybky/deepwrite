import { ipcRenderer } from "electron";
import type {
  ConversationPersistenceApi,
  RendererStateLoadResult
} from "@deepwrite/contracts";
import { IPC_EVENT_CHANNEL } from "@deepwrite/contracts/preload";
import { callCommand, callVoidCommand } from "./command";
import { conversationHistory } from "./conversation-history-api";

async function loadConversationPersistence(
  key: string
): Promise<unknown | undefined> {
  const result = await callCommand<RendererStateLoadResult>(
    "rendererState.load",
    { key },
    undefined,
    "cmd_renderer_state_load"
  );
  return result.found ? result.value : undefined;
}

function saveConversationPersistence(
  key: string,
  value: unknown
): Promise<void> {
  return callVoidCommand(
    "rendererState.save",
    { key, value },
    undefined,
    "cmd_renderer_state_save"
  );
}

function removeConversationPersistence(key: string): Promise<void> {
  return callVoidCommand(
    "rendererState.remove",
    { key },
    undefined,
    "cmd_renderer_state_remove"
  );
}

export const conversationPersistence: ConversationPersistenceApi = {
  history: conversationHistory,
  onBeforeClose(handler) {
    const listener = (_event: Electron.IpcRendererEvent, value: unknown) => {
      if (
        !value ||
        typeof value !== "object" ||
        (value as { type?: unknown }).type !== "rendererState.flushRequested" ||
        typeof (value as { id?: unknown }).id !== "string"
      ) {
        return;
      }
      const requestId = (value as { id: string }).id;
      void Promise.resolve()
        .then(handler)
        .then(
          (reason) =>
            reason === undefined ? { ok: true } : { ok: false, reason },
          () => ({ ok: false, reason: "failed" })
        )
        .then((result) =>
          callVoidCommand(
            "rendererState.flushCompleted",
            { requestId, ...result },
            undefined,
            "cmd_renderer_state_flushed"
          )
        )
        .catch(() => undefined);
    };
    ipcRenderer.on(IPC_EVENT_CHANNEL, listener);
    function setReady(enabled: boolean): void {
      void callVoidCommand(
        "rendererState.flushReady",
        { enabled },
        undefined,
        "cmd_renderer_state_flush_ready"
      ).catch(() => undefined);
    }
    setReady(true);
    return () => {
      ipcRenderer.removeListener(IPC_EVENT_CHANNEL, listener);
      setReady(false);
    };
  },
  load: loadConversationPersistence,
  save: saveConversationPersistence,
  remove: removeConversationPersistence,
  async migrateHistory(input) {
    const result = await callCommand<{ ok: boolean }>(
      "rendererState.migrateHistory",
      input,
      undefined,
      "cmd_renderer_state_migrate_history"
    );
    return result.ok;
  },
  listHistoryKeys: () =>
    callCommand(
      "rendererState.listHistoryKeys",
      {},
      undefined,
      "cmd_renderer_state_list_history"
    )
};
