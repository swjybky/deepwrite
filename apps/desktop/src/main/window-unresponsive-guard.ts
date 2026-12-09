import type { ShutdownLogDetails, StartupLog } from "./startup-log";

export type UnresponsiveRecoveryAction = "wait" | "reload" | "force-quit";

export interface UnresponsiveWindow {
  id: number;
  isDestroyed(): boolean;
  on(
    event: "unresponsive" | "responsive" | "closed",
    listener: () => void
  ): unknown;
  webContents: {
    id: number;
    getOSProcessId(): number;
    reload(): void;
    on(
      event: "render-process-gone" | "did-navigate",
      listener: () => void
    ): unknown;
  };
}

interface UnresponsiveEntry {
  window: UnresponsiveWindow;
  senderId: number;
  since: number;
  controller: AbortController;
  timer?: ReturnType<typeof setTimeout> | undefined;
}

export function createWindowUnresponsiveGuard(options: {
  log: StartupLog;
  promptDelayMs?: number;
  now?: () => number;
  shouldSuppressPrompt?: (window: UnresponsiveWindow) => boolean;
  onUnresponsive?: (window: UnresponsiveWindow, senderId: number) => void;
  onResponsive?: (window: UnresponsiveWindow, senderId: number) => void;
  promptRecovery: (
    window: UnresponsiveWindow,
    signal: AbortSignal
  ) => Promise<UnresponsiveRecoveryAction>;
  onReload: (window: UnresponsiveWindow, senderId: number) => void;
  onForceQuit: (window: UnresponsiveWindow, senderId: number) => void;
}) {
  const promptDelayMs = options.promptDelayMs ?? 10_000;
  const now = options.now ?? Date.now;
  const unresponsiveSenders = new Set<number>();
  const entries = new Map<number, UnresponsiveEntry>();

  function clearEntry(windowId: number): UnresponsiveEntry | undefined {
    const entry = entries.get(windowId);
    if (!entry) return undefined;
    if (entry.timer !== undefined) {
      clearTimeout(entry.timer);
      entry.timer = undefined;
    }
    entries.delete(windowId);
    unresponsiveSenders.delete(entry.senderId);
    entry.controller.abort();
    return entry;
  }

  function schedulePrompt(entry: UnresponsiveEntry): void {
    const { signal } = entry.controller;
    if (signal.aborted || entry.window.isDestroyed()) return;
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      if (signal.aborted || entry.window.isDestroyed()) return;
      if (options.shouldSuppressPrompt?.(entry.window)) {
        schedulePrompt(entry);
        return;
      }
      void prompt(entry);
    }, promptDelayMs);
  }

  async function prompt(entry: UnresponsiveEntry): Promise<void> {
    const { window, senderId, controller } = entry;
    try {
      const action = await options.promptRecovery(window, controller.signal);
      if (controller.signal.aborted || window.isDestroyed()) return;
      if (action === "reload") options.onReload(window, senderId);
      if (action === "force-quit") options.onForceQuit(window, senderId);
    } catch {
      // A failed native dialog must leave a still-hung window recoverable.
    }
    // A reload request may itself hang before a new main document commits.
    schedulePrompt(entry);
  }

  function attach(window: UnresponsiveWindow): void {
    const windowId = window.id;
    const senderId = window.webContents.id;

    window.on("unresponsive", () => {
      if (window.isDestroyed() || entries.has(windowId)) return;
      const entry: UnresponsiveEntry = {
        window,
        senderId,
        since: now(),
        controller: new AbortController()
      };
      entries.set(windowId, entry);
      unresponsiveSenders.add(senderId);
      const shutdown: ShutdownLogDetails = { windowId, senderId };
      try {
        shutdown.rendererPid = window.webContents.getOSProcessId();
      } catch {
        // The renderer may already be gone when Electron reports the hang.
      }
      options.log.write("renderer.unresponsive", { shutdown });
      options.onUnresponsive?.(window, senderId);
      schedulePrompt(entry);
    });

    window.on("responsive", () => {
      const entry = clearEntry(windowId);
      if (!entry) return;
      options.log.write("renderer.responsive", {
        shutdown: {
          windowId,
          senderId,
          elapsedMs: Math.max(0, now() - entry.since)
        }
      });
      options.onResponsive?.(window, senderId);
    });

    const cleanup = () => {
      clearEntry(windowId);
    };
    window.webContents.on("render-process-gone", cleanup);
    window.webContents.on("did-navigate", cleanup);
    window.on("closed", cleanup);
  }

  return {
    attach,
    isWindowUnresponsive: (windowId: number) => entries.has(windowId),
    isSenderUnresponsive: (senderId: number) =>
      unresponsiveSenders.has(senderId)
  };
}
