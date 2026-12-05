import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { ipcRenderer } from "electron";
import {
  CommandEnvelopeSchema,
  type RendererBeforeCloseHandler
} from "@deepwrite/contracts";
import { conversationPersistence } from "../preload/conversation-persistence-api";
import {
  createRendererStateFlushCoordinator,
  RendererCloseCancelled
} from "./renderer-state-flush";

vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    ipcRenderer: Object.assign(new EventEmitter(), { invoke: vi.fn() })
  };
});

describe("renderer close acknowledgement across preload and main", () => {
  function request(handler: RendererBeforeCloseHandler) {
    const coordinator = createRendererStateFlushCoordinator();
    vi.mocked(ipcRenderer.invoke).mockImplementation(
      async (_channel, envelope) =>
        coordinator.handleCommand(9, CommandEnvelopeSchema.parse(envelope))
    );
    const dispose = conversationPersistence.onBeforeClose!(handler);
    const window = {
      isDestroyed: () => false,
      webContents: {
        id: 9,
        send: (channel: string, value: unknown) =>
          (ipcRenderer as EventEmitter).emit(channel, {}, value)
      }
    };
    return coordinator.request(window).finally(dispose);
  }

  it("returns a distinct cancellation for an explicit decision and accepts a successful retry", async () => {
    await expect(request(async () => "cancelled")).rejects.toBeInstanceOf(
      RendererCloseCancelled
    );
    await expect(request(async () => undefined)).resolves.toBeUndefined();
  });

  it("retains a diagnostic for conflicts, concurrent edits, and write failures", async () => {
    await expect(request(async () => "conflict")).rejects.toThrow("版本冲突");
    await expect(request(async () => "changed")).rejects.toThrow("又有更改");
    await expect(
      request(async () => {
        throw new Error("disk full");
      })
    ).rejects.toThrow("尚未保存");
  });
});
