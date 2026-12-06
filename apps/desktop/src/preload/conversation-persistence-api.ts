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
    const requests = new Map<string, () => void>();
    const recentRequestIds = new Set<string>();
    const listener = (_event: Electron.IpcRendererEvent, value: unknown) => {
      if (!value || typeof value !== "object") return;
      const event = value as {
        type?: unknown;
        id?: unknown;
        payload?: { requestId?: unknown };
      };
      if (event.type === "rendererState.flushCancelled") {
        const requestId = event.payload?.requestId;
        if (typeof requestId === "string") requests.get(requestId)?.();
        return;
      }
      if (
        event.type !== "rendererState.flushRequested" ||
        typeof event.id !== "string"
      )
        return;
      const requestId = event.id;
      if (requests.has(requestId) || recentRequestIds.has(requestId)) return;
      recentRequestIds.add(requestId);
      if (recentRequestIds.size > 64)
        recentRequestIds.delete(recentRequestIds.values().next().value!);
      let cancelled = false;
      const cancelListeners = new Set<() => void>();
      function cancel(): void {
        cancelled = true;
        for (const listener of cancelListeners) {
          try {
            listener();
          } catch {
            // Cancellation must notify every observer.
          }
        }
        cancelListeners.clear();
      }
      requests.set(requestId, cancel);
      void Promise.resolve()
        .then(() => {
          if (cancelled) return "cancelled" as const;
          return handler({
            isCancelled: () => cancelled,
            checkpoint(step) {
              if (cancelled) return;
              void callVoidCommand(
                "rendererState.flushProgress",
                { requestId, step },
                undefined,
                "cmd_renderer_state_flush_progress"
              ).catch(() => undefined);
            },
            onCancelled(listener) {
              if (cancelled) listener();
              else cancelListeners.add(listener);
              return () => cancelListeners.delete(listener);
            },
            reveal: () =>
              cancelled
                ? Promise.resolve()
                : callVoidCommand(
                    "rendererState.flushReveal",
                    { requestId },
                    undefined,
                    "cmd_renderer_state_flush_reveal"
                  )
          });
        })
        .then(
          (reason) =>
            reason === undefined ? { ok: true } : { ok: false, reason },
          () => ({ ok: false, reason: "failed" })
        )
        .then((result) => {
          if (cancelled) return;
          return callVoidCommand(
            "rendererState.flushCompleted",
            { requestId, ...result },
            undefined,
            "cmd_renderer_state_flushed"
          );
        })
        .catch(() => undefined)
        .finally(() => requests.delete(requestId));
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
      for (const cancel of requests.values()) cancel();
      requests.clear();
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
