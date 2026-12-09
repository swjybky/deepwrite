import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStartupLog } from "./startup-log";
import {
  createWindowUnresponsiveGuard,
  type UnresponsiveRecoveryAction
} from "./window-unresponsive-guard";

function createFakeWindow(id = 1, senderId = 101) {
  let destroyed = false;
  const webContents = Object.assign(new EventEmitter(), {
    id: senderId,
    getOSProcessId: vi.fn(() => 14578),
    reload: vi.fn()
  });
  const win = Object.assign(new EventEmitter(), {
    id,
    isDestroyed: () => destroyed,
    destroy: () => {
      destroyed = true;
      win.emit("closed");
    },
    webContents
  });
  return win;
}

const tempDirs: string[] = [];
function makeLog() {
  const dir = mkdtempSync(join(tmpdir(), "deepwrite-unresponsive-"));
  tempDirs.push(dir);
  return createStartupLog(dir);
}

function deferredDecision() {
  let resolve!: (action: UnresponsiveRecoveryAction) => void;
  const promise = new Promise<UnresponsiveRecoveryAction>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

afterEach(() => {
  vi.useRealTimers();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("window unresponsive guard", () => {
  it("logs unresponsive/responsive transitions and cancels recovery prompt if window recovers before threshold", async () => {
    vi.useFakeTimers();
    let now = 1_000;
    const log = makeLog();
    const promptRecovery = vi.fn(
      async (): Promise<UnresponsiveRecoveryAction> => "wait"
    );
    const onUnresponsive = vi.fn();
    const guard = createWindowUnresponsiveGuard({
      log,
      promptDelayMs: 10_000,
      now: () => now,
      onUnresponsive,
      promptRecovery,
      onReload: vi.fn(),
      onForceQuit: vi.fn()
    });
    const win = createFakeWindow(7, 70);
    guard.attach(win);

    win.emit("unresponsive");
    win.emit("unresponsive");
    expect(win.webContents.getOSProcessId).toHaveBeenCalledTimes(1);
    expect(guard.isWindowUnresponsive(7)).toBe(true);
    expect(guard.isSenderUnresponsive(70)).toBe(true);
    expect(onUnresponsive).toHaveBeenCalledWith(win, 70);

    now += 4_500;
    await vi.advanceTimersByTimeAsync(4_500);
    win.emit("responsive");
    expect(guard.isWindowUnresponsive(7)).toBe(false);
    expect(guard.isSenderUnresponsive(70)).toBe(false);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(promptRecovery).not.toHaveBeenCalled();

    const records = readFileSync(log.path, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(records.map((r) => r.event)).toEqual([
      "renderer.unresponsive",
      "renderer.responsive"
    ]);
    expect(records[0]).toMatchObject({
      windowId: 7,
      senderId: 70,
      rendererPid: 14578
    });
    expect(records[1]).toMatchObject({
      windowId: 7,
      senderId: 70,
      elapsedMs: 4_500
    });
  });

  it("prompts recovery after threshold and supports wait, reload, and force-quit actions", async () => {
    vi.useFakeTimers();
    const log = makeLog();
    const promptRecovery = vi
      .fn<() => Promise<UnresponsiveRecoveryAction>>()
      .mockResolvedValueOnce("wait")
      .mockResolvedValueOnce("reload")
      .mockResolvedValueOnce("force-quit");
    const onReload = vi.fn();
    const win = createFakeWindow(9, 90);
    const onForceQuit = vi.fn(() => win.destroy());
    const guard = createWindowUnresponsiveGuard({
      log,
      promptDelayMs: 10_000,
      promptRecovery,
      onReload,
      onForceQuit
    });
    guard.attach(win);

    win.emit("unresponsive");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(promptRecovery).toHaveBeenCalledTimes(1);
    expect(guard.isWindowUnresponsive(9)).toBe(true);

    // Requesting a reload doesn't guarantee a hung renderer can navigate.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(promptRecovery).toHaveBeenCalledTimes(2);
    expect(onReload).toHaveBeenCalledWith(win, 90);
    win.webContents.emit("did-start-loading");
    win.webContents.emit("did-frame-navigate");
    win.webContents.emit("did-navigate-in-page");
    expect(guard.isWindowUnresponsive(9)).toBe(true);

    // The same hang offers force-quit again without another unresponsive event.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onForceQuit).toHaveBeenCalledWith(win, 90);
    expect(guard.isWindowUnresponsive(9)).toBe(false);
  });

  it.each(["responsive", "render-process-gone", "did-navigate", "closed"])(
    "dismisses the open prompt on %s and ignores its stale force-quit decision",
    async (event) => {
      vi.useFakeTimers();
      const first = deferredDecision();
      const second = deferredDecision();
      const promptRecovery = vi
        .fn((_window: unknown, _signal: AbortSignal) => second.promise)
        .mockReturnValueOnce(first.promise);
      const onForceQuit = vi.fn();
      const onReload = vi.fn();
      const guard = createWindowUnresponsiveGuard({
        log: makeLog(),
        promptRecovery,
        onForceQuit,
        onReload
      });
      const win = createFakeWindow();
      guard.attach(win);
      win.emit("unresponsive");
      await vi.advanceTimersByTimeAsync(10_000);
      const originalSignal = promptRecovery.mock.calls[0]![1];
      expect(originalSignal.aborted).toBe(false);

      if (event === "closed") win.destroy();
      else if (event === "responsive") win.emit(event);
      else win.webContents.emit(event);
      expect(originalSignal.aborted).toBe(true);
      expect(guard.isWindowUnresponsive(win.id)).toBe(false);
      expect(guard.isSenderUnresponsive(win.webContents.id)).toBe(false);

      if (event !== "closed") {
        win.emit("unresponsive");
        await vi.advanceTimersByTimeAsync(10_000);
        const nextSignal = promptRecovery.mock.calls[1]![1];
        expect(nextSignal).not.toBe(originalSignal);
        expect(nextSignal.aborted).toBe(false);
      }
      first.resolve("force-quit");
      await vi.advanceTimersByTimeAsync(10_000);
      expect(onForceQuit).not.toHaveBeenCalled();
      expect(promptRecovery).toHaveBeenCalledTimes(event === "closed" ? 1 : 2);
      second.resolve("reload");
      await vi.advanceTimersByTimeAsync(0);
      expect(onReload).toHaveBeenCalledTimes(event === "closed" ? 0 : 1);
    }
  );

  it("retries a failed dialog while the renderer PID is unavailable", async () => {
    vi.useFakeTimers();
    const log = makeLog();
    const promptRecovery = vi
      .fn<() => Promise<UnresponsiveRecoveryAction>>()
      .mockRejectedValueOnce(new Error("dialog unavailable"))
      .mockResolvedValueOnce("wait");
    const guard = createWindowUnresponsiveGuard({
      log,
      promptDelayMs: 10_000,
      promptRecovery,
      onReload: vi.fn(),
      onForceQuit: vi.fn()
    });
    const win = createFakeWindow(11, 110);
    win.webContents.getOSProcessId.mockImplementation(() => {
      throw new Error("process gone");
    });
    guard.attach(win);

    win.emit("unresponsive");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(promptRecovery).toHaveBeenCalledTimes(2);
    expect(guard.isSenderUnresponsive(110)).toBe(true);
    expect(JSON.parse(readFileSync(log.path, "utf8"))).not.toHaveProperty(
      "rendererPid"
    );
  });
});
