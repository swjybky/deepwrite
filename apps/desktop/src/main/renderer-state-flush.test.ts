import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEnvelope } from "@deepwrite/contracts";
import {
  createRendererStateFlushCoordinator,
  RendererUnresponsiveError
} from "./renderer-state-flush";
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

function flushWindow(id: number) {
  return {
    isDestroyed: () => false,
    webContents: { id, isCrashed: vi.fn(() => false), send: vi.fn() }
  };
}

afterEach(() => vi.useRealTimers());

describe("conversation flush before close", () => {
  it("asks again on late readiness instead of treating an unregistered renderer as saved", async () => {
    const coordinator = createRendererStateFlushCoordinator();
    const window = flushWindow(9);
    let saved = false;
    const waiting = coordinator.request(window).then(() => {
      saved = true;
    });
    await Promise.resolve();
    expect(saved).toBe(false);
    expect(window.webContents.send).toHaveBeenCalledTimes(1);
    coordinator.handleCommand(
      9,
      createEnvelope(
        "rendererState.flushReady",
        { enabled: true },
        { id: "ready-late" }
      )
    );
    expect(window.webContents.send).toHaveBeenCalledTimes(2);
    const request = window.webContents.send.mock.calls[0]![1] as { id: string };
    expect(
      (window.webContents.send.mock.calls[1]![1] as { id: string }).id
    ).toBe(request.id);
    expect(saved).toBe(false);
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

  it("still saves a live renderer whose readiness registration was lost", async () => {
    const coordinator = createRendererStateFlushCoordinator(65_000, {
      handshakeTimeoutMs: 5_000
    });
    const window = flushWindow(11);
    const ready = (enabled: boolean, id: string) =>
      coordinator.handleCommand(
        11,
        createEnvelope("rendererState.flushReady", { enabled }, { id })
      );
    ready(true, "ready-1");
    ready(false, "ready-lost");
    const waiting = coordinator.request(window);
    const request = window.webContents.send.mock.calls[0]![1] as {
      id: string;
      type: string;
    };
    expect(request.type).toBe("rendererState.flushRequested");
    coordinator.handleCommand(
      11,
      createEnvelope(
        "rendererState.flushCompleted",
        { requestId: request.id, ok: true },
        { id: "saved-unregistered" }
      )
    );
    await expect(waiting).resolves.toBeUndefined();
  });

  it("reports an unregistered renderer that never answers as unresponsive so quit can be forced", async () => {
    vi.useFakeTimers();
    const coordinator = createRendererStateFlushCoordinator(65_000, {
      handshakeTimeoutMs: 5_000
    });
    const waiting = coordinator.request(flushWindow(12));
    const rejected = expect(waiting).rejects.toMatchObject({
      reason: "handshake_timeout"
    });
    await vi.advanceTimersByTimeAsync(5_000);
    await rejected;
  });

  it("cancels exit when readiness never arrives", async () => {
    vi.useFakeTimers();
    const coordinator = createRendererStateFlushCoordinator(1_000);
    const waiting = expect(
      coordinator.request(flushWindow(10))
    ).rejects.toThrow("超时");
    await vi.advanceTimersByTimeAsync(1_000);
    await waiting;
  });

  it("waits for the matching renderer acknowledgement and deduplicates close requests", async () => {
    const coordinator = createRendererStateFlushCoordinator();
    const window = flushWindow(7);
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
    const window = flushWindow(7);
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
    const window = flushWindow(7);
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
    const window = flushWindow(7);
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
    let destroyed = false;
    const window = Object.assign(new EventEmitter(), {
      isDestroyed: () => destroyed,
      close: vi.fn(),
      destroy: vi.fn(() => {
        if (destroyed) return;
        destroyed = true;
        window.emit("closed");
      }),
      webContents: contents
    });
    return window;
  }

  it("recognizes a crashed renderer before and during a flush and accepts a new document after reload", async () => {
    const coordinator = createRendererStateFlushCoordinator();
    const window = flushWindow(12);
    const { webContents } = window;
    const ready = createEnvelope(
      "rendererState.flushReady",
      { enabled: true },
      { id: "ready" }
    );
    coordinator.handleCommand(12, ready);
    const first = coordinator.request(window);
    webContents.isCrashed.mockReturnValue(true);
    coordinator.markUnresponsive(12, "process_gone");
    await expect(first).rejects.toMatchObject({ reason: "process_gone" });
    await expect(coordinator.request(window)).rejects.toMatchObject({
      reason: "process_gone"
    });

    webContents.isCrashed.mockReturnValue(false);
    webContents.send.mockClear();
    const next = coordinator.request(window);
    expect(webContents.send).toHaveBeenCalledTimes(1);
    coordinator.handleCommand(12, ready);
    expect(webContents.send).toHaveBeenCalledTimes(2);
    const { id: requestId } = webContents.send.mock.calls[1]![1] as {
      id: string;
    };
    coordinator.handleCommand(
      12,
      createEnvelope(
        "rendererState.flushCompleted",
        { requestId, ok: true },
        { id: "done" }
      )
    );
    await next;
  });

  it.each(["saving", "unloading"])(
    "requires a fresh save if navigation commits while %s",
    async (phase) => {
      vi.useFakeTimers();
      const window = closeWindow();
      const write = deferred();
      const flush = vi
        .fn()
        .mockReturnValueOnce(write.promise)
        .mockResolvedValueOnce(undefined);
      const guard = guardConversationWindowClose(window, {
        skip: () => false,
        flush,
        onError: vi.fn()
      });
      const old = expect(guard.request()).rejects.toMatchObject({
        reason: "navigated"
      });
      if (phase === "unloading") write.resolve();
      await vi.advanceTimersByTimeAsync(0);
      guard.navigated();
      await old;
      write.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(window.close).toHaveBeenCalledTimes(phase === "unloading" ? 1 : 0);

      const closeEvent = { preventDefault: vi.fn() };
      window.emit("close", closeEvent);
      expect(closeEvent.preventDefault).toHaveBeenCalledOnce();
      const retry = guard.request();
      await vi.advanceTimersByTimeAsync(0);
      expect(flush).toHaveBeenCalledTimes(2);
      window.emit("closed");
      await retry;
    }
  );

  it("shares native failure confirmation with an overlapping quit until the window actually closes", async () => {
    vi.useFakeTimers();
    const window = closeWindow();
    const decision = deferred();
    const confirmForceClose = vi.fn(() => decision.promise.then(() => true));
    const failure = new RendererUnresponsiveError("hung", "unresponsive");
    const onError = vi.fn();
    const guard = guardConversationWindowClose(window, {
      skip: () => false,
      flush: vi.fn(async () => {
        throw failure;
      }),
      canForceClose: (error) => error === failure,
      confirmForceClose,
      onError
    });
    window.emit("close", { preventDefault: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    const quit = guard.request();
    const result = quit.then(
      () => "closed",
      () => "cancelled"
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(confirmForceClose).toHaveBeenCalledOnce();
    expect(window.destroy).not.toHaveBeenCalled();
    decision.resolve();
    expect(await result).toBe("closed");
    expect(window.destroy).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
  });

  it("continues utility cleanup after a confirmed destroy even if the main write queue never settles", async () => {
    vi.useFakeTimers();
    const window = closeWindow();
    const guard = guardConversationWindowClose(window, {
      skip: () => false,
      flush: () => deferred().promise,
      onError: vi.fn()
    });
    const shutdownUtilities = vi.fn(async () => undefined);
    const shutdown = createGracefulShutdown({
      flushRenderer: () => guard.request(),
      shutdownUtilities,
      flushUsage: () => undefined,
      reportUsage: () => undefined,
      complete: vi.fn(),
      cancel: vi.fn()
    });
    shutdown.begin();
    await vi.advanceTimersByTimeAsync(0);
    expect(shutdownUtilities).not.toHaveBeenCalled();
    guard.forceDestroy();
    await vi.advanceTimersByTimeAsync(0);
    expect(shutdownUtilities).toHaveBeenCalledOnce();
  });

  it("ignores an old affirmative answer after a save veto even if a later close is already pending", async () => {
    vi.useFakeTimers();
    const window = closeWindow();
    const first = deferred();
    const second = deferred();
    const decision = deferred();
    const confirmForceClose = vi.fn((_kind: string, _signal: AbortSignal) =>
      decision.promise.then(() => true)
    );
    const guard = guardConversationWindowClose(window, {
      skip: () => false,
      flush: vi
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise),
      confirmForceClose,
      onError: vi.fn()
    });
    const veto = expect(guard.request()).rejects.toThrow("veto");
    window.emit("close", { preventDefault: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    expect(confirmForceClose).toHaveBeenCalledOnce();
    first.reject(new Error("veto"));
    await veto;
    expect(confirmForceClose.mock.calls[0]![1].aborted).toBe(true);
    const next = guard.request();
    decision.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(window.destroy).not.toHaveBeenCalled();
    second.resolve();
    await vi.advanceTimersByTimeAsync(0);
    window.emit("closed");
    await next;
  });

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

  it("throws RendererUnresponsiveError on handshake timeout but grants full save window after first progress", async () => {
    vi.useFakeTimers();
    const reveal = vi.fn();
    const coordinator = createRendererStateFlushCoordinator(65_000, {
      handshakeTimeoutMs: 4_000,
      reveal
    });
    const window = flushWindow(42);
    coordinator.handleCommand(
      42,
      createEnvelope(
        "rendererState.flushReady",
        { enabled: true },
        { id: "r1" }
      )
    );

    const noHandshake = coordinator.request(window);
    const rejected = expect(noHandshake).rejects.toBeInstanceOf(
      RendererUnresponsiveError
    );
    await vi.advanceTimersByTimeAsync(4_000);
    await rejected;
    expect(reveal).not.toHaveBeenCalled();

    const slowSave = coordinator.request(window);
    const requestEvent = window.webContents.send.mock.calls
      .map(([, event]) => event as { id: string; type: string })
      .filter((event) => event.type === "rendererState.flushRequested")
      .at(-1)!;
    let settled = false;
    void slowSave.then(() => {
      settled = true;
    });
    coordinator.handleCommand(
      42,
      createEnvelope(
        "rendererState.flushProgress",
        { requestId: requestEvent.id, step: "floating-documents" as const },
        { id: "p1" }
      )
    );
    await vi.advanceTimersByTimeAsync(30_000);
    expect(settled).toBe(false);
    coordinator.handleCommand(
      42,
      createEnvelope(
        "rendererState.flushCompleted",
        { requestId: requestEvent.id, ok: true },
        { id: "c1" }
      )
    );
    await slowSave;
    expect(settled).toBe(true);
  });

  it("rejects immediately with RendererUnresponsiveError when window is unresponsive before or during flush", async () => {
    let unresponsive = true;
    const coordinator = createRendererStateFlushCoordinator(65_000, {
      isUnresponsive: () => unresponsive
    });
    const window = flushWindow(55);
    coordinator.handleCommand(
      55,
      createEnvelope(
        "rendererState.flushReady",
        { enabled: true },
        { id: "r1" }
      )
    );

    await expect(coordinator.request(window)).rejects.toMatchObject({
      name: "RendererUnresponsiveError",
      reason: "unresponsive"
    });
    expect(window.webContents.send).not.toHaveBeenCalled();

    unresponsive = false;
    const pending = coordinator.request(window);
    const rejected = expect(pending).rejects.toMatchObject({
      name: "RendererUnresponsiveError",
      reason: "unresponsive"
    });
    coordinator.markUnresponsive(55);
    await rejected;
  });

  it("supports forceDestroy on hung windows and upgrades repeated close attempts while still running shutdownUtilities", async () => {
    vi.useFakeTimers();
    const window = closeWindow();
    const flushBlocked = deferred();
    const decision = deferred();
    const confirmForceClose = vi.fn(() => decision.promise.then(() => true));
    const guard = guardConversationWindowClose(window, {
      skip: () => false,
      flush: () => flushBlocked.promise,
      onError: vi.fn(),
      confirmForceClose
    });
    const shutdownUtilities = vi.fn(async () => undefined);
    const onPendingRetry = vi.fn(() => guard.retry());
    const complete = vi.fn();
    const shutdown = createGracefulShutdown({
      flushRenderer: () => guard.request(),
      shutdownUtilities,
      flushUsage: () => undefined,
      reportUsage: () => undefined,
      complete,
      cancel: vi.fn(),
      onPendingRetry
    });

    shutdown.begin();
    await vi.advanceTimersByTimeAsync(0);
    window.emit("close", { preventDefault: vi.fn() });
    expect(confirmForceClose).toHaveBeenCalledOnce();

    shutdown.begin();
    expect(onPendingRetry).toHaveBeenCalledOnce();
    expect(confirmForceClose).toHaveBeenCalledOnce();

    decision.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(window.destroy).toHaveBeenCalledOnce();
    expect(shutdownUtilities).toHaveBeenCalledOnce();
    expect(complete).toHaveBeenCalledOnce();
  });

  it("re-prompts unresponsive force-close when a pending prompt is aborted by a renderer crash", async () => {
    vi.useFakeTimers();
    const window = closeWindow();
    const flushBlocked = deferred();
    const pendingDecision = deferred();
    const unresponsiveDecision = deferred();
    const confirmForceClose = vi
      .fn<
        (
          kind: "pending" | "unresponsive",
          signal: AbortSignal
        ) => Promise<boolean>
      >()
      .mockImplementationOnce(() => pendingDecision.promise.then(() => false))
      .mockImplementationOnce(() =>
        unresponsiveDecision.promise.then(() => true)
      );
    const failure = new RendererUnresponsiveError("crashed", "process_gone");
    const guard = guardConversationWindowClose(window, {
      skip: () => false,
      flush: () => flushBlocked.promise,
      canForceClose: (error) => error === failure,
      confirmForceClose,
      onError: vi.fn()
    });

    const closing = guard.request();
    window.emit("close", { preventDefault: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    expect(confirmForceClose).toHaveBeenCalledTimes(1);
    expect(confirmForceClose.mock.calls[0]![0]).toBe("pending");

    guard.dismissPrompt();
    flushBlocked.reject(failure);
    await vi.advanceTimersByTimeAsync(0);
    expect(confirmForceClose.mock.calls[0]![1].aborted).toBe(true);
    expect(confirmForceClose).toHaveBeenCalledTimes(1);

    pendingDecision.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(confirmForceClose).toHaveBeenCalledTimes(2);
    expect(confirmForceClose.mock.calls[1]![0]).toBe("unresponsive");

    unresponsiveDecision.resolve();
    await closing;
    expect(window.destroy).toHaveBeenCalledOnce();
  });

  it("skips onPendingRetry when force-quit enters an already pending shutdown", async () => {
    vi.useFakeTimers();
    const flushBlocked = deferred();
    const onPendingRetry = vi.fn();
    const shutdown = createGracefulShutdown({
      flushRenderer: () => flushBlocked.promise,
      shutdownUtilities: vi.fn(async () => undefined),
      flushUsage: () => undefined,
      reportUsage: () => undefined,
      complete: vi.fn(),
      cancel: vi.fn(),
      onPendingRetry
    });

    shutdown.begin();
    await vi.advanceTimersByTimeAsync(0);
    shutdown.begin({ retryPending: false });
    expect(onPendingRetry).not.toHaveBeenCalled();

    shutdown.begin();
    expect(onPendingRetry).toHaveBeenCalledOnce();
    flushBlocked.resolve();
    await vi.advanceTimersByTimeAsync(0);
  });
});
