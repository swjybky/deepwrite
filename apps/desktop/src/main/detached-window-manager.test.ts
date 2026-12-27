import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app, type BrowserWindow } from "electron";
import { createDefaultAppearanceSettings } from "@deepwrite/contracts";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createDesktopWindow } from "./create-desktop-window";
import { DetachedWindowManager } from "./detached-window-manager";
import { TrustedWindowRegistry } from "./trusted-window-registry";

vi.mock("electron", () => {
  const display = {
    id: 1,
    workArea: { x: 0, y: 0, width: 1920, height: 1080 }
  };
  return {
    app: { getPath: vi.fn() },
    screen: {
      getPrimaryDisplay: () => display,
      getAllDisplays: () => [display],
      getDisplayMatching: () => display
    }
  };
});
vi.mock("./create-desktop-window", () => ({ createDesktopWindow: vi.fn() }));

function makeWindow() {
  let enabled = true,
    destroyed = false,
    pinned = false,
    minimized = false,
    maximized = false;
  const window = Object.assign(new EventEmitter(), {
    webContents: { mainFrame: {}, isDestroyed: () => destroyed },
    isDestroyed: () => destroyed,
    isEnabled: () => enabled,
    setEnabled: (value: boolean) => {
      enabled = value;
    },
    isMinimized: () => minimized,
    minimize: () => {
      minimized = true;
    },
    restore: () => {
      minimized = false;
    },
    show: vi.fn(),
    focus: vi.fn(),
    isMaximized: () => maximized,
    maximize: () => {
      maximized = true;
    },
    getNormalBounds: () => ({ x: 80, y: 64, width: 1010, height: 620 }),
    isAlwaysOnTop: () => pinned,
    setAlwaysOnTop: (value: boolean) => {
      pinned = value;
    },
    close: () => {
      const event = { preventDefault: vi.fn() };
      window.emit("close", event);
      if (!event.preventDefault.mock.calls.length) window.destroy();
    },
    destroy: () => {
      destroyed = true;
      window.emit("closed");
    }
  });
  return window as unknown as BrowserWindow;
}

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "deepwrite-detached-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  vi.mocked(app.getPath).mockReturnValue(dir);
  vi.mocked(createDesktopWindow).mockClear().mockImplementation(makeWindow);
  const registry = new TrustedWindowRegistry();
  const options = {
    log: { path: "", write: vi.fn() },
    registry,
    getMainWindow: () => undefined,
    getAppearance: createDefaultAppearanceSettings,
    onCreated: vi.fn(),
    onChange: vi.fn(),
    beforeClose: vi.fn(async () => ({ approved: true, teamId: "team1" })),
    onReturn: vi.fn()
  };
  const manager = new DetachedWindowManager(options);
  return { manager, options, registry };
}

describe("detached window lifecycle", () => {
  it("restores an existing instance and keeps the pin scoped to that instance", async () => {
    const { manager, options } = setup();
    const first = manager.open("agent-teams", "team1");
    first.minimize();
    expect(manager.open("agent-teams")).toBe(first);
    expect(first.isMinimized()).toBe(false);
    expect(first.focus).toHaveBeenCalledOnce();
    expect(options.onCreated).toHaveBeenCalledOnce();
    manager.setAlwaysOnTop("agent-teams", true);
    expect(options.onChange).toHaveBeenLastCalledWith([
      { key: "agent-teams", alwaysOnTop: true }
    ]);
    first.maximize();
    await manager.closeAll();
    const next = new DetachedWindowManager(options).open("agent-teams");
    expect(next.isAlwaysOnTop()).toBe(false);
    expect(next.isMaximized()).toBe(true);
    expect(
      vi.mocked(createDesktopWindow).mock.lastCall?.[2]?.bounds
    ).toMatchObject(first.getNormalBounds());
  });
  it("coalesces native close attempts and permits retry after cancellation or save errors", async () => {
    const { manager, options } = setup();
    const window = manager.open("agent-teams");
    options.beforeClose
      .mockResolvedValueOnce({ approved: false, teamId: "team1" })
      .mockRejectedValueOnce(new Error("save failed"));
    window.close();
    window.close();
    expect(await manager.closeAll()).toBe(false);
    expect(options.beforeClose).toHaveBeenCalledOnce();
    expect(await manager.closeAll()).toBe(false);
    expect(window.isDestroyed()).toBe(false);
    expect(await manager.closeAll()).toBe(true);
    expect(window.isDestroyed()).toBe(true);
    expect(options.onReturn).not.toHaveBeenCalled();
  });
  it("keeps every window usable when a later editor cancels quit", async () => {
    const { manager, options } = setup();
    const chat = manager.open("more-feature:chat-assistant");
    const team = manager.open("agent-teams");
    let paused = false;
    options.beforeClose
      .mockResolvedValueOnce({ approved: true, teamId: "" })
      .mockImplementationOnce(async () => {
        paused = !chat.isEnabled();
        return { approved: false, teamId: "team1" };
      });
    expect(await manager.closeAll()).toBe(false);
    expect(paused).toBe(true);
    expect(chat.isDestroyed()).toBe(false);
    expect(chat.isEnabled()).toBe(true);
    expect(team.isDestroyed()).toBe(false);
    expect(await manager.closeAll()).toBe(true);
    expect(manager.list()).toEqual([]);
  });
  it("removes a returned window before navigating and retains unrelated windows", async () => {
    const { manager, options, registry } = setup();
    const team = manager.open("agent-teams");
    const chat = manager.open("more-feature:chat-assistant");
    options.onReturn.mockImplementation(() =>
      expect(manager.getWindow("agent-teams")).toBeUndefined()
    );
    expect(await manager.returnToMain("agent-teams")).toBe(true);
    expect(options.onReturn).toHaveBeenCalledExactlyOnceWith(
      "agent-teams",
      "team1"
    );
    expect(registry.hasContents(team.webContents)).toBe(false);
    expect(registry.hasContents(chat.webContents)).toBe(true);
    await manager.destroyAll();
    expect(chat.isDestroyed()).toBe(true);
    expect(manager.list()).toEqual([]);
    expect(options.beforeClose).toHaveBeenCalledOnce();
  });
  it("removes a failed startup without affecting a later retry", () => {
    const { manager } = setup();
    const failed = manager.open("agent-teams");
    vi.mocked(createDesktopWindow).mock.lastCall?.[1].fail(
      new Error("preload")
    );
    expect(failed.isDestroyed()).toBe(true);
    expect(manager.list()).toEqual([]);
    expect(manager.open("agent-teams")).not.toBe(failed);
  });
});

describe("trusted IPC senders", () => {
  it("rejects guests, subframes, closed windows and detached callers of main-only commands", () => {
    const registry = new TrustedWindowRegistry();
    const main = makeWindow(),
      detached = makeWindow(),
      guest = makeWindow();
    const event = ({ webContents: sender }: BrowserWindow) => ({
      sender,
      senderFrame: sender.mainFrame
    });
    registry.register(main, "main");
    registry.register(detached, "agent-teams");
    expect(registry.isTrustedSender(event(main), "main-only")).toBe(true);
    expect(registry.isTrustedSender(event(detached), "main-only")).toBe(false);
    expect(registry.resolve(event(detached))?.window).toBe(detached);
    expect(registry.isTrustedSender(event(guest))).toBe(false);
    expect(
      registry.isTrustedSender({
        ...event(main),
        senderFrame: guest.webContents.mainFrame
      })
    ).toBe(false);
    expect(
      registry.isTrustedSender({ ...event(main), senderFrame: null })
    ).toBe(false);
    main.destroy();
    expect(registry.isTrustedSender(event(main))).toBe(false);
  });
});
