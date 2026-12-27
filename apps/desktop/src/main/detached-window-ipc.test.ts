import { EventEmitter } from "node:events";
import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import { describe, expect, it, vi } from "vitest";
import {
  DetachedWindowKeySchema,
  type DetachedEvent,
  type DetachedWindowKey
} from "@deepwrite/contracts";
import { createDetachedIpc } from "./detached-window-ipc";
import type { DetachedWindowManager } from "./detached-window-manager";
import { TrustedWindowRegistry } from "./trusted-window-registry";

const handle = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({ ipcMain: { handle }, BrowserWindow: {} }));
function setup() {
  const registry = new TrustedWindowRegistry();
  const ipc = createDetachedIpc(registry);
  function register(role: "main" | DetachedWindowKey) {
    const send = vi.fn<(_channel: string, event: DetachedEvent) => void>();
    const sender = Object.assign(new EventEmitter(), {
      mainFrame: {},
      send,
      isDestroyed: () => false
    });
    const window = Object.assign(new EventEmitter(), {
      webContents: sender,
      isDestroyed: () => false
    }) as unknown as BrowserWindow;
    registry.register(window, role);
    const event = {
      sender,
      senderFrame: sender.mainFrame
    } as unknown as IpcMainInvokeEvent;
    return { event, window, send };
  }
  const main = register("main");
  const teams = register("agent-teams");
  const manager = {
    open: vi.fn(),
    setAlwaysOnTop: vi.fn(() => true),
    returnToMain: vi.fn(() => true)
  };
  ipc.register(
    manager as unknown as DetachedWindowManager,
    async () => main.window,
    vi.fn(),
    () => false
  );
  const invoke = handle.mock.lastCall![1] as (
    event: IpcMainInvokeEvent,
    request: unknown
  ) => Promise<unknown>;
  return { ipc, invoke, main, teams, manager };
}

describe("detached window IPC", () => {
  it("only admits concrete feature keys", () => {
    expect(DetachedWindowKeySchema.parse("more-feature:rank-radar")).toBe(
      "more-feature:rank-radar"
    );
    for (const key of [
      "more",
      "more-features",
      "more-feature:unknown",
      "more-feature:",
      "agent-teams?x"
    ])
      expect(DetachedWindowKeySchema.safeParse(key).success).toBe(false);
  });
  it("limits creation to main, pinning to self, and restoration to self or main", async () => {
    const { invoke, main, teams, manager } = setup();
    const key = "agent-teams";
    const open = { type: "open", key };
    expect(await invoke(teams.event, open)).toBe(false);
    expect(await invoke(main.event, open)).toBe(true);
    expect(manager.open).toHaveBeenCalledTimes(1);
    expect(await invoke(main.event, { type: "pin", key, pinned: true })).toBe(
      false
    );
    expect(await invoke(teams.event, { type: "pin", key, pinned: true })).toBe(
      true
    );
    expect(
      await invoke(teams.event, {
        type: "return",
        key: "more-feature:rank-radar"
      })
    ).toBe(false);
    expect(await invoke(main.event, { type: "return", key })).toBe(true);
    expect(
      await invoke(teams.event, {
        type: "main",
        action: { type: "prepareSync" }
      })
    ).toBe(false);
  });
  it("only accepts a single close decision from the original window", async () => {
    const { ipc, invoke, main, teams } = setup();
    const decision = ipc.request(teams.window);
    const event = teams.send.mock.lastCall![1];
    if (event.type !== "prepareClose") throw new Error("Missing request");
    const reply = {
      type: "response",
      requestId: event.requestId,
      allow: true,
      teamId: "team-1"
    };
    expect(await invoke(main.event, reply)).toBe(false);
    expect(await invoke(teams.event, reply)).toBe(true);
    await expect(decision).resolves.toEqual({
      approved: true,
      teamId: "team-1"
    });
    expect(await invoke(teams.event, reply)).toBe(false);
  });
  it("vetoes a pending close if the responding page changes", async () => {
    const { ipc, teams } = setup();
    const decision = ipc.request(teams.window);
    teams.window.webContents.emit("did-start-loading");
    await expect(decision).resolves.toEqual({ approved: false });
  });
});
