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

interface FlushWindow {
  isDestroyed(): boolean;
  webContents: { id: number; send(channel: string, value: unknown): void };
}

type FlushFailureReason =
  RendererCloseBlockReason | "timeout" | "reset" | "send_failed";

interface PendingFlush {
  requestId: string;
  promise: Promise<void>;
  finish(error?: Error, reason?: FlushFailureReason): void;
  send(): void;
  reveal(): void;
  progress(step: RendererCloseStep): void;
}

/** Keeps Core alive until the renderer's serialized write queue is durable. */
export function createRendererStateFlushCoordinator(
  timeoutMs = 65_000,
  options: {
    reveal?(window: FlushWindow): void;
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

  function reset(senderId: number): void {
    ready.delete(senderId);
    pending
      .get(senderId)
      ?.finish(new Error("会话保存期间窗口已关闭或重新加载。"), "reset");
  }

  function handleCommand(
    senderId: number,
    command: CommandEnvelope
  ): CommandResult | undefined {
    if (command.type === "rendererState.flushReady") {
      if (command.payload.enabled) {
        ready.add(senderId);
        pending.get(senderId)?.send();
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
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((yes, no) => {
      resolve = yes;
      reject = no;
    });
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
    const timer = setTimeout(
      () => finish(new Error("等待对话保存超时，已取消关闭窗口。"), "timeout"),
      timeoutMs
    );
    function finish(error?: Error, reason?: FlushFailureReason): void {
      if (pending.get(senderId)?.requestId !== requestId) return;
      clearTimeout(timer);
      pending.delete(senderId);
      if (error) {
        log("renderer.flush.cancelled", reason ?? "failed");
        if (sent && !window!.isDestroyed()) {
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
        reveal();
        reject(error);
      } else {
        log("renderer.flush.completed");
        resolve();
      }
    }
    let sent = false;
    function send(): void {
      if (sent) return;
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
      }
    }
    function reveal(): void {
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
      send,
      reveal,
      progress: (step) => log("renderer.flush.step", undefined, step)
    });
    log("renderer.flush.waiting");
    // Missing readiness is not a successful save. Wait for registration or
    // cancel the exit on timeout instead of silently discarding the renderer.
    if (ready.has(senderId)) send();
    return promise;
  }

  return { request, handleCommand, reset };
}
