import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ipcRenderer } from "electron";
import {
  CommandEnvelopeSchema,
  type RendererBeforeCloseContext,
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

afterEach(() => vi.useRealTimers());

describe("renderer close acknowledgement across preload and main", () => {
  function setup(handler: RendererBeforeCloseHandler, timeoutMs = 65_000) {
    const reveal = vi.fn();
    const coordinator = createRendererStateFlushCoordinator(timeoutMs, {
      reveal
    });
    vi.mocked(ipcRenderer.invoke).mockImplementation(
      async (_channel, envelope) =>
        coordinator.handleCommand(9, CommandEnvelopeSchema.parse(envelope))
    );
    const dispose = conversationPersistence.onBeforeClose!(handler);
    const window = {
      isDestroyed: () => false,
      webContents: {
        id: 9,
        isCrashed: () => false,
        send: vi.fn((channel: string, value: unknown) =>
          (ipcRenderer as EventEmitter).emit(channel, {}, value)
        )
      }
    };
    return { coordinator, window, dispose, reveal };
  }

  function request(handler: RendererBeforeCloseHandler) {
    const { coordinator, window, dispose } = setup(handler);
    return coordinator.request(window).finally(dispose);
  }

  it("returns a distinct cancellation for an explicit decision and accepts a successful retry", async () => {
    await expect(request(async () => "cancelled")).rejects.toBeInstanceOf(
      RendererCloseCancelled
    );
    await expect(request(async () => undefined)).resolves.toBeUndefined();
  });

  it("deduplicates handshake delivery, reveals the requesting window, and cancels stale work", async () => {
    vi.useFakeTimers();
    let firstContext!: RendererBeforeCloseContext;
    let finishFirst!: () => void;
    const cancelled = vi.fn();
    const handler = vi
      .fn<RendererBeforeCloseHandler>()
      .mockImplementationOnce(async (context) => {
        firstContext = context!;
        context!.onCancelled(cancelled);
        await context!.reveal();
        await new Promise<void>((resolve) => {
          finishFirst = resolve;
        });
      })
      .mockResolvedValueOnce(undefined);
    const { coordinator, window, dispose, reveal } = setup(handler, 100);
    try {
      const first = expect(coordinator.request(window)).rejects.toThrow("超时");
      await vi.advanceTimersByTimeAsync(0);
      expect(reveal).toHaveBeenCalledWith(window);
      const [channel, event] = window.webContents.send.mock.calls[0]!;
      window.webContents.send(channel, event);
      await vi.advanceTimersByTimeAsync(0);
      expect(handler).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(100);
      await first;
      expect(firstContext.isCancelled()).toBe(true);
      expect(cancelled).toHaveBeenCalledOnce();
      await expect(coordinator.request(window)).resolves.toBeUndefined();
      const completed = () =>
        vi
          .mocked(ipcRenderer.invoke)
          .mock.calls.filter(
            ([, command]) =>
              (command as { type?: string }).type ===
              "rendererState.flushCompleted"
          );
      const completedCount = completed().length;
      finishFirst();
      window.webContents.send(channel, event);
      await vi.advanceTimersByTimeAsync(0);
      expect(handler).toHaveBeenCalledTimes(2);
      expect(completed()).toHaveLength(completedCount);
    } finally {
      dispose();
    }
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
