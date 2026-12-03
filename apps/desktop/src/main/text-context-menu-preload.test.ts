import { describe, expect, it, vi } from "vitest";
import { ipcRenderer } from "electron";
import {
  createEnvelope,
  TEXT_CONTEXT_MENU_COMMAND_CHANNEL,
  TEXT_CONTEXT_MENU_EVENT_CHANNEL,
  TextContextMenuCommandSchema,
  type TextContextMenuCommand
} from "@deepwrite/contracts";
import { textContextMenu } from "../preload/text-context-menu-api";

vi.mock("electron", () => ({
  ipcRenderer: { on: vi.fn(), removeListener: vi.fn(), send: vi.fn() }
}));

describe("text menu preload bridge", () => {
  it("forwards outgoing replies for Main-boundary schema validation", () => {
    const command = createEnvelope(
      "textContextMenu.reply",
      { phase: "cancel" as const },
      { id: "test_reply", correlationId: "test_menu" }
    );
    textContextMenu.reply(command);
    expect(ipcRenderer.send).toHaveBeenCalledWith(
      TEXT_CONTEXT_MENU_COMMAND_CHANNEL,
      command
    );
    expect(TextContextMenuCommandSchema.safeParse(command).success).toBe(true);
    expect(
      TextContextMenuCommandSchema.safeParse({
        ...command,
        protocolVersion: 99
      } as unknown as TextContextMenuCommand).success
    ).toBe(false);
  });
  it("filters malformed inbound events and removes subscriptions", () => {
    const listener = vi.fn();
    const dispose = textContextMenu.subscribe(listener);
    const handler = vi.mocked(ipcRenderer.on).mock.lastCall![1];
    handler({} as Electron.IpcRendererEvent, {
      type: "textContextMenu.event",
      payload: { phase: "prepare" }
    });
    expect(listener).not.toHaveBeenCalled();
    const event = createEnvelope(
      "textContextMenu.event",
      { phase: "prepare" },
      { id: "test_menu" }
    );
    handler({} as Electron.IpcRendererEvent, event);
    expect(listener).toHaveBeenCalledExactlyOnceWith(event);
    dispose();
    expect(ipcRenderer.removeListener).toHaveBeenCalledWith(
      TEXT_CONTEXT_MENU_EVENT_CHANNEL,
      handler
    );
  });
});
