import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEnvelope } from "@deepwrite/contracts";
import { createRendererStateFlushCoordinator } from "./renderer-state-flush";
import { guardConversationWindowClose } from "./conversation-window-close";
import { createGracefulShutdown } from "./graceful-shutdown";

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

afterEach(() => vi.useRealTimers());

describe("conversation flush before close", () => {
  it("waits for late readiness instead of treating an unregistered renderer as saved", async () => {
    const coordinator = createRendererStateFlushCoordinator();
    const window = {
      isDestroyed: () => false,
      webContents: { id: 9, send: vi.fn() }
    };
    let saved = false;
    const waiting = coordinator.request(window).then(() => {
      saved = true;
    });
    await Promise.resolve();
    expect(saved).toBe(false);
    expect(window.webContents.send).not.toHaveBeenCalled();
    coordinator.handleCommand(
      9,
      createEnvelope(
        "rendererState.flushReady",
        { enabled: true },
        { id: "ready-late" }
      )
    );
    const request = window.webContents.send.mock.calls[0]![1] as { id: string };
    coordinator.handleCommand(
      9,
      createEnvelope(
        "rendererState.flushCompleted",
        {
          requestId: request.id,
          ok: true
        },
        { id: "saved-late" }
      )
    );
    await waiting;
    expect(saved).toBe(true);
  });

  it("cancels exit when readiness never arrives", async () => {
    vi.useFakeTimers();
    const coordinator = createRendererStateFlushCoordinator(1_000);
    const waiting = expect(
      coordinator.request({
        isDestroyed: () => false,
        webContents: { id: 10, send: vi.fn() }
      })
    ).rejects.toThrow("超时");
    await vi.advanceTimersByTimeAsync(1_000);
    await waiting;
  });

  it("waits for the matching renderer acknowledgement and deduplicates close requests", async () => {
    const coordinator = createRendererStateFlushCoordinator();
    const window = {
      isDestroyed: () => false,
      webContents: { id: 7, send: vi.fn() }
    };
    coordinator.handleCommand(
      7,
      createEnvelope(
        "rendererState.flushReady",
        { enabled: true },
        { id: "ready", correlationId: "ready" }
      )
    );
    const waiting = coordinator.request(window);
    expect(coordinator.request(window)).toBe(waiting);
    const request = window.webContents.send.mock.calls[0]![1] as { id: string };
    let saved = false;
    void waiting.then(() => {
      saved = true;
    });
    const completion = createEnvelope(
      "rendererState.flushCompleted",
      { requestId: request.id, ok: true },
      { id: "done", correlationId: "done" }
    );
    coordinator.handleCommand(8, completion);
    await Promise.resolve();
    expect(saved).toBe(false);
    coordinator.handleCommand(7, completion);
    await waiting;
    expect(saved).toBe(true);
  });

  it("records only current request and sender progress without changing the close decision", async () => {
    const log = vi.fn();
    const coordinator = createRendererStateFlushCoordinator(1_000, { log });
    const window = {
      isDestroyed: () => false,
      webContents: { id: 7, send: vi.fn() }
    };
    coordinator.handleCommand(
      7,
      createEnvelope(
        "rendererState.flushReady",
        { enabled: true },
        { id: "ready" }
      )
    );
    const waiting = coordinator.request(window);
    const { id: requestId } = window.webContents.send.mock.calls[0]![1] as {
      id: string;
    };
    const progress = (id: string) =>
      createEnvelope(
        "rendererState.flushProgress",
        { requestId: id, step: "long-editor" as const },
        { id: "progress" }
      );
    coordinator.handleCommand(8, progress(requestId));
    coordinator.handleCommand(7, progress("stale"));
    expect(
      log.mock.calls.filter(([event]) => event === "renderer.flush.step")
    ).toHaveLength(0);
    coordinator.handleCommand(7, progress(requestId));
    expect(log).toHaveBeenCalledWith(
      "renderer.flush.step",
      expect.objectContaining({ requestId, senderId: 7, step: "long-editor" })
    );
    coordinator.handleCommand(
      7,
      createEnvelope(
        "rendererState.flushCompleted",
        { requestId, ok: true },
        { id: "done" }
      )
    );
    await waiting;
    coordinator.handleCommand(7, progress(requestId));
    expect(
      log.mock.calls.filter(([event]) => event === "renderer.flush.step")
    ).toHaveLength(1);
  });

  it("rejects a failed save or timeout instead of authorizing a destructive close", async () => {
    vi.useFakeTimers();
    const coordinator = createRendererStateFlushCoordinator(1_000);
    const window = {
      isDestroyed: () => false,
      webContents: { id: 7, send: vi.fn() }
    };
    coordinator.handleCommand(
      7,
      createEnvelope(
        "rendererState.flushReady",
        { enabled: true },
        { id: "ready", correlationId: "ready" }
      )
    );
    const failure = expect(coordinator.request(window)).rejects.toThrow(
      "尚未保存"
    );
    const request = window.webContents.send.mock.calls[0]![1] as { id: string };
    coordinator.handleCommand(
      7,
      createEnvelope(
        "rendererState.flushCompleted",
        { requestId: request.id, ok: false },
        { id: "failed", correlationId: "failed" }
      )
    );
    await failure;
    const timeout = expect(coordinator.request(window)).rejects.toThrow("超时");
    await vi.advanceTimersByTimeAsync(1_000);
    await timeout;
  });

  it("ignores a late decision from a timed-out close while a new close is waiting", async () => {
    vi.useFakeTimers();
    const coordinator = createRendererStateFlushCoordinator(1_000);
    const window = {
      isDestroyed: () => false,
      webContents: { id: 7, send: vi.fn() }
    };
    coordinator.handleCommand(
      7,
      createEnvelope(
        "rendererState.flushReady",
        { enabled: true },
        { id: "ready" }
      )
    );
    const first = expect(coordinator.request(window)).rejects.toThrow("超时");
    await vi.advanceTimersByTimeAsync(1_000);
    await first;
    const second = coordinator.request(window);
    const acknowledged = vi.fn();
    void second.then(acknowledged);
    const requests = window.webContents.send.mock.calls
      .map(([, event]) => event as { id: string; type: string })
      .filter((event) => event.type === "rendererState.flushRequested")
      .map((event) => event.id);
    function confirm(requestId: string) {
      coordinator.handleCommand(
        7,
        createEnvelope(
          "rendererState.flushCompleted",
          { requestId, ok: true },
          { id: "done" }
        )
      );
    }
    confirm(requests[0]!);
    await Promise.resolve();
    expect(acknowledged).not.toHaveBeenCalled();
    confirm(requests[1]!);
    await second;
    expect(acknowledged).toHaveBeenCalledOnce();
  });

  function closeWindow() {
    const contents = new EventEmitter();
    const window = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      close: vi.fn(),
      webContents: contents
    });
    return window;
  }

  it("lets a window close only after its final write and permits retry after failure", async () => {
    const window = closeWindow();
    const first = deferred();
    const second = deferred();
    const flush = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const onError = vi.fn();
    guardConversationWindowClose(window, { skip: () => false, flush, onError });
    const event = { preventDefault: vi.fn() };
    window.emit("close", event);
    window.emit("close", event);
    await vi.waitFor(() => expect(flush).toHaveBeenCalledOnce());
    expect(window.close).not.toHaveBeenCalled();
    first.reject(new Error("模拟磁盘失败"));
    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
    window.emit("close", event);
    await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(2));
    second.resolve();
    await vi.waitFor(() => expect(window.close).toHaveBeenCalledOnce());
    window.emit("closed");
  });

  it("keeps Core available when unloading is vetoed and waits for closed on retry", async () => {
    vi.useFakeTimers();
    const window = closeWindow();
    const flush = vi.fn(async () => undefined);
    const guard = guardConversationWindowClose(window, {
      skip: () => false,
      flush,
      onError: vi.fn()
    });
    const shutdownUtilities = vi.fn(async () => undefined);
    const cancel = vi.fn();
    const coordinator = createGracefulShutdown({
      flushRenderer: () => guard.request(),
      shutdownUtilities,
      flushUsage: () => undefined,
      reportUsage: () => undefined,
      cancel,
      complete: vi.fn()
    });
    coordinator.begin();
    await vi.advanceTimersByTimeAsync(0);
    expect(window.close).toHaveBeenCalledOnce();
    const firstClose = { preventDefault: vi.fn() };
    window.emit("close", firstClose);
    expect(firstClose.preventDefault).not.toHaveBeenCalled();
    window.webContents.emit("will-prevent-unload");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(cancel).toHaveBeenCalledOnce();
    expect(shutdownUtilities).not.toHaveBeenCalled();

    coordinator.begin();
    await vi.advanceTimersByTimeAsync(0);
    expect(flush).toHaveBeenCalledTimes(2);
    expect(window.close).toHaveBeenCalledTimes(2);
    const secondClose = { preventDefault: vi.fn() };
    window.emit("close", secondClose);
    expect(secondClose.preventDefault).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(shutdownUtilities).not.toHaveBeenCalled();
    window.emit("closed");
    await vi.advanceTimersByTimeAsync(0);
    expect(shutdownUtilities).toHaveBeenCalledOnce();
  });

  it("expires unused native close authorization and requires a fresh save on retry", async () => {
    vi.useFakeTimers();
    const window = closeWindow();
    const otherWindow = closeWindow();
    const flush = vi.fn(async () => undefined);
    const guard = guardConversationWindowClose(window, {
      skip: () => false,
      flush,
      onError: vi.fn(),
      closeTimeoutMs: 100
    });
    const otherGuard = guardConversationWindowClose(otherWindow, {
      skip: () => false,
      flush,
      onError: vi.fn()
    });
    const first = expect(guard.request()).rejects.toMatchObject({
      reason: "timeout"
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(window.close).toHaveBeenCalledOnce();
    const otherEvent = { preventDefault: vi.fn() };
    otherWindow.emit("close", otherEvent);
    expect(otherEvent.preventDefault).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(0);
    expect(otherWindow.close).toHaveBeenCalledOnce();
    const otherClose = otherGuard.request();
    otherWindow.emit("close", { preventDefault: vi.fn() });
    otherWindow.emit("closed");
    await otherClose;
    await vi.advanceTimersByTimeAsync(100);
    await first;

    const retryEvent = { preventDefault: vi.fn() };
    window.emit("close", retryEvent);
    expect(retryEvent.preventDefault).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(0);
    expect(flush).toHaveBeenCalledTimes(3);
    const final = guard.request();
    window.emit("close", { preventDefault: vi.fn() });
    window.emit("closed");
    await final;
  });

  it("does not change shutdown mode or start a second round after irreversible cleanup starts", async () => {
    vi.useFakeTimers();
    const cleanup = deferred();
    const flushRenderer = vi.fn(async () => undefined);
    const shutdownUtilities = vi.fn(() => cleanup.promise);
    const complete = vi.fn();
    const coordinator = createGracefulShutdown({
      flushRenderer,
      shutdownUtilities,
      flushUsage: () => undefined,
      reportUsage: () => undefined,
      complete,
      cancel: vi.fn()
    });
    coordinator.begin();
    await vi.advanceTimersByTimeAsync(0);
    coordinator.begin({ installUpdate: true });
    coordinator.begin();
    cleanup.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(flushRenderer).toHaveBeenCalledOnce();
    expect(shutdownUtilities).toHaveBeenCalledExactlyOnceWith(false);
    expect(complete).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("keeps Core alive past the old fixed shutdown delay until the renderer finishes", async () => {
    vi.useFakeTimers();
    const write = deferred();
    const shutdownUtilities = vi.fn(async () => undefined);
    const complete = vi.fn();
    const coordinator = createGracefulShutdown({
      flushRenderer: () => write.promise,
      shutdownUtilities,
      flushUsage: async () => undefined,
      reportUsage: async () => undefined,
      complete,
      cancel: vi.fn()
    });
    coordinator.begin();
    coordinator.begin({ installUpdate: true });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(shutdownUtilities).not.toHaveBeenCalled();
    write.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(shutdownUtilities).toHaveBeenCalledOnce();
    expect(complete).toHaveBeenCalledWith(true);
  });
});
