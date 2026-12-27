import { randomUUID } from "node:crypto";
import { BrowserWindow, ipcMain } from "electron";
import {
  DetachedCommandSchema,
  type DetachedEvent,
  type DetachedMainAction,
  type DetachedWindowKey
} from "@deepwrite/contracts";
import {
  DETACHED_COMMAND_CHANNEL,
  DETACHED_EVENT_CHANNEL
} from "@deepwrite/contracts/preload";
import type { TrustedWindowRegistry } from "./trusted-window-registry";
import type { DetachedWindowManager } from "./detached-window-manager";

interface Decision {
  approved: boolean;
  teamId?: string;
}
export function createDetachedIpc(registry: TrustedWindowRegistry) {
  const pending = new Map<
    string,
    {
      window: BrowserWindow;
      message: DetachedEvent;
      finish: (decision: Decision) => void;
    }
  >();
  function send(window: BrowserWindow, event: DetachedEvent) {
    window.webContents.send(DETACHED_EVENT_CHANNEL, event);
  }
  function broadcast(event: DetachedEvent, except?: Electron.WebContents) {
    for (const window of BrowserWindow.getAllWindows()) {
      if (
        !window.isDestroyed() &&
        window.webContents !== except &&
        registry.hasContents(window.webContents)
      )
        send(window, event);
    }
  }
  function request(
    window: BrowserWindow,
    action?: DetachedMainAction
  ): Promise<Decision> {
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const contents = window.webContents;
      const cancel = () => finish({ approved: false });
      const timer = setTimeout(cancel, 120_000);
      // A close prompt may be waiting behind the caller or in a minimized window.
      const revealPrompt = action
        ? undefined
        : setTimeout(() => {
            if (window.isDestroyed()) return;
            if (window.isMinimized()) window.restore();
            window.show();
            window.focus();
          }, 350);
      function finish(decision: Decision) {
        clearTimeout(timer);
        clearTimeout(revealPrompt);
        pending.delete(requestId);
        window.off("closed", cancel);
        contents.off("render-process-gone", cancel);
        contents.off("did-start-loading", cancel);
        resolve(decision);
      }
      const message: DetachedEvent = action
        ? { type: "main", requestId, action }
        : { type: "prepareClose", requestId };
      pending.set(requestId, { window, message, finish });
      window.once("closed", cancel);
      contents.once("render-process-gone", cancel);
      contents.once("did-start-loading", cancel);
      send(window, message);
    });
  }
  function register(
    manager: DetachedWindowManager,
    getMain: () => Promise<BrowserWindow>,
    reveal: (window: BrowserWindow) => void,
    quitting: () => boolean
  ) {
    ipcMain.handle(DETACHED_COMMAND_CHANNEL, async (event, raw: unknown) => {
      const owner = registry.resolve(event);
      if (!owner) throw new Error("Untrusted window");
      const command = DetachedCommandSchema.parse(raw);
      const main = owner.role === "main";
      switch (command.type) {
        case "list":
          // The renderer subscribes before listing. Replay close requests made during bootstrap.
          for (const entry of pending.values()) {
            if (
              entry.window === owner.window &&
              entry.message.type === "prepareClose"
            )
              send(owner.window, entry.message);
          }
          return manager.list();
        case "response": {
          const entry = pending.get(command.requestId);
          if (entry?.window !== owner.window) return false;
          entry.finish({
            approved: command.allow,
            ...(command.teamId ? { teamId: command.teamId } : {})
          });
          return true;
        }
        case "open":
          if (!main || quitting()) return false;
          manager.open(command.key, command.teamId);
          return true;
        case "focus": {
          if (!main) return false;
          const window = manager.getWindow(command.key);
          if (
            window &&
            command.seed &&
            command.key === "more-feature:chat-assistant"
          )
            send(window, { type: "chatSeed", seed: command.seed });
          return manager.focus(command.key);
        }
        case "pin":
          return (
            owner.role === command.key &&
            manager.setAlwaysOnTop(command.key, command.pinned)
          );
        case "return":
          return (
            !quitting() &&
            (main || owner.role === command.key) &&
            manager.returnToMain(command.key)
          );
        case "main": {
          if (main || quitting()) return false;
          const action = command.action;
          const sync =
            action.type === "prepareSync" || action.type === "refreshSync";
          if (sync && owner.role !== "more-feature:device-sync") return false;
          const window = await getMain();
          if (!sync && action.type !== "refreshCatalog") reveal(window);
          return (await request(window, action)).approved;
        }
      }
    });
  }
  return {
    register,
    broadcast,
    request,
    send,
    returned: (
      window: BrowserWindow,
      key: DetachedWindowKey,
      teamId?: string
    ) => send(window, { type: "returned", key, teamId })
  };
}
