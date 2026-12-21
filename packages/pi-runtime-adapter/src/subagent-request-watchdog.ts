import type { StreamFn } from "@earendil-works/pi-agent-core";
import {
  createAssistantMessageEventStream,
  type Api,
  type AssistantMessage,
  type AssistantMessageEvent,
  type Model
} from "@earendil-works/pi-ai";

// Reasoning models that do not stream their thinking can stay silent for
// several minutes on a large task; only a request this quiet is treated as hung.
export const DEFAULT_SUBAGENT_FIRST_CONTENT_TIMEOUT_MS = 15 * 60_000;
export const DEFAULT_SUBAGENT_IDLE_TIMEOUT_MS = 5 * 60_000;

export interface SubagentRequestTimeouts {
  /** Max wait until first text/thinking/toolcall event. 0 disables it. */
  firstContentTimeoutMs?: number;
  /** Max silence between events after first content. 0 disables it. */
  idleTimeoutMs?: number;
  /** Clock override for deterministic elapsedMs tracking in tests. */
  now?: () => number;
}

export interface SubagentRequestWatchdog {
  streamFn: StreamFn;
  /** Elapsed duration (ms) of the latest completed or failed model request. */
  lastElapsedMs(): number | undefined;
}

function resolveWindowMs(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function isContentEvent(event: AssistantMessageEvent): boolean {
  return (
    (event.type === "text_delta" && event.delta.length > 0) ||
    (event.type === "thinking_delta" && event.delta.length > 0) ||
    event.type === "toolcall_start" ||
    event.type === "toolcall_delta" ||
    event.type === "toolcall_end"
  );
}

function createFailureMessage(
  model: Model<Api>,
  partialMessage: AssistantMessage | undefined,
  errorMessage: string,
  aborted: boolean
): AssistantMessage {
  return {
    role: "assistant",
    content: partialMessage?.content ?? [{ type: "text", text: "" }],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: partialMessage?.usage ?? {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
    },
    stopReason: aborted ? "aborted" : "error",
    errorMessage,
    timestamp: Date.now()
  };
}

/**
 * Enforces per-request first-content and post-content idle watchdogs on child
 * model streams while recording each attempt's elapsed duration (`elapsedMs`).
 * Tool execution and retry backoffs remain outside the request lifetime.
 */
export function createSubagentRequestWatchdog(
  source: StreamFn,
  timeouts?: SubagentRequestTimeouts
): SubagentRequestWatchdog {
  const firstMs = resolveWindowMs(
    timeouts?.firstContentTimeoutMs,
    DEFAULT_SUBAGENT_FIRST_CONTENT_TIMEOUT_MS
  );
  const idleMs = resolveWindowMs(
    timeouts?.idleTimeoutMs,
    DEFAULT_SUBAGENT_IDLE_TIMEOUT_MS
  );
  const now = timeouts?.now ?? Date.now;
  let lastElapsedMs: number | undefined;

  const streamFn: StreamFn = (model, context, options) => {
    const forwarded = createAssistantMessageEventStream();
    const startedAt = now();
    const requestController = new AbortController();
    let finished = false;
    let contentStarted = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let partialMessage: AssistantMessage | undefined;
    let timeoutMessage: string | undefined;
    let rejectExpired: ((error: Error) => void) | undefined;

    const clearTimer = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };

    const onCallerAbort = (): void => {
      requestController.abort();
    };
    options?.signal?.addEventListener("abort", onCallerAbort, { once: true });
    if (options?.signal?.aborted) requestController.abort();

    const expired = new Promise<never>((_resolve, reject) => {
      rejectExpired = reject;
    });
    // Prevent unhandled rejection if the stream completes or errors normally.
    expired.catch(() => {});

    const finishWith = (event: AssistantMessageEvent): void => {
      if (finished) return;
      finished = true;
      clearTimer();
      lastElapsedMs = Math.max(0, now() - startedAt);
      options?.signal?.removeEventListener("abort", onCallerAbort);
      forwarded.push(event);
    };

    const arm = (phase: "first-content" | "idle", ms: number): void => {
      clearTimer();
      if (finished || ms <= 0) return;
      timer = setTimeout(() => {
        timer = undefined;
        timeoutMessage = `Model ${phase} timeout (${ms} ms)`;
        requestController.abort();
        rejectExpired?.(new Error(timeoutMessage));
      }, ms);
      timer.unref?.();
    };

    void (async () => {
      let iterator: AsyncIterator<AssistantMessageEvent> | undefined;
      try {
        arm("first-content", firstMs);
        const stream = await Promise.race([
          Promise.resolve(
            source(model, context, {
              ...options,
              signal: requestController.signal
            })
          ),
          expired
        ]);
        iterator = stream[Symbol.asyncIterator]();
        while (!finished) {
          const next = await Promise.race([iterator.next(), expired]);
          if (next.done) break;
          const event = next.value;
          if ("partial" in event) partialMessage = event.partial;
          if (event.type === "done" || event.type === "error") {
            finishWith(event);
            return;
          }
          if (!contentStarted && isContentEvent(event)) {
            contentStarted = true;
            arm("idle", idleMs);
          } else if (contentStarted) {
            arm("idle", idleMs);
          }
          forwarded.push(event);
        }
        if (!finished) {
          if (timeoutMessage) {
            finishWith({
              type: "error",
              reason: "error",
              error: createFailureMessage(
                model,
                partialMessage,
                timeoutMessage,
                false
              )
            });
          } else {
            const aborted = options?.signal?.aborted === true;
            finishWith({
              type: "error",
              reason: aborted ? "aborted" : "error",
              error: createFailureMessage(
                model,
                partialMessage,
                aborted
                  ? "模型请求已中止。"
                  : "Model stream ended without a terminal event.",
                aborted
              )
            });
          }
        }
      } catch (error: unknown) {
        if (timeoutMessage) {
          void iterator?.return?.().catch(() => {});
          finishWith({
            type: "error",
            reason: "error",
            error: createFailureMessage(
              model,
              partialMessage,
              timeoutMessage,
              false
            )
          });
          return;
        }
        const aborted = options?.signal?.aborted === true;
        finishWith({
          type: "error",
          reason: aborted ? "aborted" : "error",
          error: createFailureMessage(
            model,
            partialMessage,
            aborted
              ? "模型请求已中止。"
              : error instanceof Error
                ? error.message
                : String(error),
            aborted
          )
        });
      } finally {
        clearTimer();
        options?.signal?.removeEventListener("abort", onCallerAbort);
      }
    })();

    return forwarded;
  };

  return {
    streamFn,
    lastElapsedMs: () => lastElapsedMs
  };
}
