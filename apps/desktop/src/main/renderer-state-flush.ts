import {
  createEnvelope,
  IPC_EVENT_CHANNEL,
  type CommandEnvelope,
  type CommandResult,
  type RendererCloseStep,
  type RendererCloseBlockReason
} from "@deepwrite/contracts";
import { createId } from "@deepwrite/shared";

const closeDiagnostics = {
  cancelled: "用户取消关闭窗口。",
  changed: "保存期间文档又有更改，已取消关闭窗口。",
  conflict: "文档版本冲突，已取消关闭窗口。",
  failed: "对话尚未保存，已取消关闭窗口。"
} satisfies Record<RendererCloseBlockReason, string>;

export class RendererCloseCancelled extends Error {}

export type RendererUnresponsiveReason =
  "unresponsive" | "process_gone" | "handshake_timeout";

export class RendererUnresponsiveError extends Error {
  constructor(
    message: string,
    readonly reason: RendererUnresponsiveReason
  ) {
    super(message);
    this.name = "RendererUnresponsiveError";
  }
}

interface FlushWindow {
  isDestroyed(): boolean;
  webContents: {
    id: number;
    isCrashed(): boolean;
    send(channel: string, value: unknown): void;
  };
}

type FlushFailureReason =
  | RendererCloseBlockReason
  | RendererUnresponsiveReason
  | "timeout"
  | "reset"
  | "send_failed";

interface PendingFlush {
  requestId: string;
  promise: Promise<void>;
  finish(error?: Error, reason?: FlushFailureReason): void;
  resend(): void;
  reveal(): void;
  progress(step: RendererCloseStep): void;
}

const DEFAULT_HANDSHAKE_TIMEOUT_MS = 5_000;

/** Keeps Core alive until the renderer's serialized write queue is durable. */
export function createRendererStateFlushCoordinator(
  timeoutMs = 65_000,
  options: {
    handshakeTimeoutMs?: number;
    isUnresponsive?(senderId: number): boolean;
    reveal?(window: FlushWindow): void;
    /** Diagnostics only: records renderer close-listener registration. */
    onReadiness?(senderId: number, enabled: boolean): void;
    log?(
      event: string,
      details: {
        senderId: number;
        requestId: string;
        elapsedMs: number;
        reason?: string;
        step?: RendererCloseStep;
      }
    ): void;
  } = {}
) {
  const ready = new Set<number>();
  const pending = new Map<number, PendingFlush>();
  const handshakeTimeoutMs =
    options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS;

  function reset(senderId: number): void {
    ready.delete(senderId);
    pending
      .get(senderId)
      ?.finish(new Error("会话保存期间窗口已关闭或重新加载。"), "reset");
  }

  function markUnresponsive(
    senderId: number,
    reason: "unresponsive" | "process_gone" = "unresponsive"
  ): void {
    if (reason === "process_gone") ready.delete(senderId);
    pending
      .get(senderId)
      ?.finish(
        new RendererUnresponsiveError("保存期间窗口失去响应。", reason),
        reason
      );
  }

  function handleCommand(
    senderId: number,
    command: CommandEnvelope
  ): CommandResult | undefined {
    if (command.type === "rendererState.flushReady") {
      options.onReadiness?.(senderId, command.payload.enabled);
      if (command.payload.enabled) {
        ready.add(senderId);
        pending.get(senderId)?.resend();
      } else reset(senderId);
    } else if (command.type === "rendererState.flushReveal") {
      const flush = pending.get(senderId);
      if (flush?.requestId === command.payload.requestId) flush.reveal();
    } else if (command.type === "rendererState.flushProgress") {
      const flush = pending.get(senderId);
      if (flush?.requestId === command.payload.requestId)
        flush.progress(command.payload.step);
    } else if (command.type === "rendererState.flushCompleted") {
      const flush = pending.get(senderId);
      if (flush?.requestId === command.payload.requestId) {
        if (command.payload.ok) {
          flush.finish();
        } else {
          const reason = command.payload.reason ?? "failed";
          const message = closeDiagnostics[reason];
          flush.finish(
            reason === "cancelled"
              ? new RendererCloseCancelled(message)
              : new Error(message),
            reason
          );
        }
      }
    } else {
      return undefined;
    }
    return { status: "accepted", requestId: command.id, payload: { ok: true } };
  }

  function request(window: FlushWindow | undefined): Promise<void> {
    if (!window || window.isDestroyed()) return Promise.resolve();
    const senderId = window.webContents.id;
    const existing = pending.get(senderId);
    if (existing) return existing.promise;
    const requestId = createId("renderer_state_flush");
    const started = Date.now();
    function log(
      event: string,
      reason?: string,
      step?: RendererCloseStep
    ): void {
      options.log?.(event, {
        senderId,
        requestId,
        elapsedMs: Date.now() - started,
        ...(reason ? { reason } : {}),
        ...(step ? { step } : {})
      });
    }
    const unavailable = window.webContents.isCrashed()
      ? "process_gone"
      : options.isUnresponsive?.(senderId)
        ? "unresponsive"
        : undefined;
    if (unavailable) {
      log("renderer.flush.cancelled", unavailable);
      return Promise.reject(
        new RendererUnresponsiveError(
          "窗口当前无响应，无法等待页面保存。",
          unavailable
        )
      );
    }
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    const timer = setTimeout(
      () => finish(new Error("等待对话保存超时，已取消关闭窗口。"), "timeout"),
      timeoutMs
    );
    let handshakeTimer: ReturnType<typeof setTimeout> | undefined;
    let handshakeReceived = false;
    function clearHandshakeTimer(): void {
      handshakeReceived = true;
      if (handshakeTimer !== undefined) {
        clearTimeout(handshakeTimer);
        handshakeTimer = undefined;
      }
    }
    function finish(error?: Error, reason?: FlushFailureReason): void {
      if (pending.get(senderId)?.requestId !== requestId) return;
      clearTimeout(timer);
      clearHandshakeTimer();
      pending.delete(senderId);
      if (error) {
        log("renderer.flush.cancelled", reason ?? "failed");
        if (sent && reason !== "process_gone" && !window!.isDestroyed()) {
          try {
            window!.webContents.send(
              IPC_EVENT_CHANNEL,
              createEnvelope(
                "rendererState.flushCancelled",
                { requestId },
                { id: createId("renderer_state_cancel") }
              )
            );
          } catch {
            // The renderer may already be gone.
          }
        }
        if (!(error instanceof RendererUnresponsiveError)) reveal();
        reject(error);
      } else {
        log("renderer.flush.completed");
        resolve();
      }
    }
    let sent = false;
    function send(): void {
      sent = true;
      log("renderer.flush.requested");
      try {
        window!.webContents.send(
          IPC_EVENT_CHANNEL,
          createEnvelope(
            "rendererState.flushRequested",
            {},
            { id: requestId, correlationId: requestId }
          )
        );
      } catch {
        finish(new Error("无法请求保存窗口中的对话。"), "send_failed");
        return;
      }
      if (
        !handshakeReceived &&
        handshakeTimeoutMs > 0 &&
        handshakeTimeoutMs < timeoutMs
      ) {
        if (handshakeTimer !== undefined) clearTimeout(handshakeTimer);
        handshakeTimer = setTimeout(
          () =>
            finish(
              new RendererUnresponsiveError(
                "等待页面响应保存超时，渲染进程可能已无响应。",
                "handshake_timeout"
              ),
              "handshake_timeout"
            ),
          handshakeTimeoutMs
        );
      }
    }
    function reveal(): void {
      clearHandshakeTimer();
      try {
        if (!window!.isDestroyed()) options.reveal?.(window!);
      } catch {
        // Window teardown or hiding can race a failed save; still settle it.
      }
    }
    pending.set(senderId, {
      requestId,
      promise,
      finish,
      // A listener registered after the first request missed it; the renderer
      // deduplicates by request id, so asking again is safe.
      resend: () => {
        if (!handshakeReceived) send();
      },
      reveal,
      progress: (step) => {
        clearHandshakeTimer();
        log("renderer.flush.step", undefined, step);
      }
    });
    log(
      "renderer.flush.waiting",
      ready.has(senderId) ? undefined : "unregistered"
    );
    // Always ask: a live renderer whose registration was lost still saves.
    // Without any answer the handshake timeout reports the window as
    // unresponsive, so the user can choose to force close instead of being
    // unable to quit. Missing readiness is never treated as a successful save.
    send();
    return promise;
  }

  return { request, handleCommand, reset, markUnresponsive };
}
