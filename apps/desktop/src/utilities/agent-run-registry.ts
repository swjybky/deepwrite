import {
  createEnvelope,
  type AgentRuntimeRef,
  type SystemEventEnvelope
} from "@deepwrite/contracts";
import type { AgentRuntimeEvent } from "@deepwrite/pi-runtime-adapter";
import { createId } from "@deepwrite/shared";
import { toEventEnvelope } from "./agent-event-envelope";

const MAX_ACTIVE_RUNS = 100;
/** Preserve the analysis limit while allowing concurrent creation sessions. */
const MAX_ACTIVE_EXTRAS_RUNS = 3;
export const AGENT_STREAM_BATCH_WINDOW_MS = 16;
export const AGENT_STREAM_BATCH_MAX_WINDOW_MS = 32;
export const AGENT_STREAM_MAX_BATCH_CHARS = 64_000;
export const AGENT_STREAM_MAX_PENDING_SLOTS = 64;
const HIGH_IPC_RATE_THRESHOLD_PER_SEC = 60;

export interface StreamBatcherOptions {
  windowMs?: number;
  maxWindowMs?: number;
  maxBatchChars?: number;
  maxPendingSlots?: number;
  highRateThresholdPerSec?: number;
  now?: () => number;
}

export interface StreamBatcherStats {
  pushedEvents: number;
  emittedEnvelopes: number;
  flushes: number;
  capFlushes: number;
  currentRatePerSec: number;
  peakRatePerSec: number;
}

type SubagentActivityEvent = Extract<
  AgentRuntimeEvent,
  { type: "subagent.activity" }
>;

type PendingStreamBatch =
  | {
      kind: "agent.delta" | "agent.thinking_delta";
      sessionId: string;
      runId: string;
      messageId: string;
      runtime: AgentRuntimeRef;
      chunks: string[];
    }
  | {
      kind: "agent.tool_stream";
      sessionId: string;
      runId: string;
      streamId: string;
      toolCallId?: string;
      toolName?: string;
      phase: "start" | "delta" | "end";
      args?: unknown;
      runtime: AgentRuntimeRef;
      chunks: string[];
    }
  | {
      kind: "subagent.text_delta";
      sessionId: string;
      runId: string;
      payload: Omit<SubagentActivityEvent["payload"], "activity">;
      activityType: "thinking_delta" | "message_delta";
      chunks: string[];
    };

function toBatchedRuntimeEvent(batch: PendingStreamBatch): AgentRuntimeEvent {
  if (batch.kind === "agent.tool_stream") {
    return {
      type: "agent.tool_stream",
      sessionId: batch.sessionId,
      runId: batch.runId,
      payload: {
        streamId: batch.streamId,
        phase: batch.phase,
        argumentsDelta: batch.chunks.join(""),
        runtime: batch.runtime,
        ...(batch.toolCallId ? { toolCallId: batch.toolCallId } : {}),
        ...(batch.toolName ? { toolName: batch.toolName } : {}),
        ...(batch.args !== undefined ? { args: batch.args } : {})
      }
    };
  }
  if (batch.kind === "subagent.text_delta") {
    return {
      type: "subagent.activity",
      sessionId: batch.sessionId,
      runId: batch.runId,
      payload: {
        ...batch.payload,
        activity: {
          type: batch.activityType,
          delta: batch.chunks.join("")
        }
      }
    };
  }
  return {
    type: batch.kind,
    sessionId: batch.sessionId,
    runId: batch.runId,
    payload: {
      messageId: batch.messageId,
      delta: batch.chunks.join(""),
      runtime: batch.runtime
    }
  };
}

export function createStreamEventBatcher(
  correlationId: string,
  emitEvent: (event: SystemEventEnvelope) => void,
  windowMsOrOptions:
    number | StreamBatcherOptions = AGENT_STREAM_BATCH_WINDOW_MS
) {
  const opts: StreamBatcherOptions =
    typeof windowMsOrOptions === "number"
      ? { windowMs: windowMsOrOptions }
      : windowMsOrOptions;
  const baseWindowMs = opts.windowMs ?? AGENT_STREAM_BATCH_WINDOW_MS;
  const maxWindowMs = Math.max(
    baseWindowMs,
    opts.maxWindowMs ?? AGENT_STREAM_BATCH_MAX_WINDOW_MS
  );
  const maxBatchChars = opts.maxBatchChars ?? AGENT_STREAM_MAX_BATCH_CHARS;
  const maxPendingSlots =
    opts.maxPendingSlots ?? AGENT_STREAM_MAX_PENDING_SLOTS;
  const highRateThresholdPerSec =
    opts.highRateThresholdPerSec ?? HIGH_IPC_RATE_THRESHOLD_PER_SEC;
  const now = opts.now ?? Date.now;

  // A participant's next step must not append to an earlier step across a
  // change of kind. Independent children can still share the same window.
  let batches: PendingStreamBatch[] = [];
  let mainText: Extract<PendingStreamBatch, { messageId: string }> | undefined;
  const toolSlots: Extract<
    PendingStreamBatch,
    { kind: "agent.tool_stream" }
  >[] = [];
  const childSlots = new Map<
    string,
    Extract<PendingStreamBatch, { kind: "subagent.text_delta" }>
  >();
  let bufferedChars = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  let pushedEvents = 0;
  let emittedEnvelopes = 0;
  let flushes = 0;
  let capFlushes = 0;
  let peakRatePerSec = 0;
  let emitTimestamps: number[] = [];
  let emitHead = 0;

  const pruneRateWindow = (timestamp: number): number => {
    const cutoff = timestamp - 1_000;
    while (
      emitHead < emitTimestamps.length &&
      emitTimestamps[emitHead]! <= cutoff
    ) {
      emitHead += 1;
    }
    if (emitHead >= 64 && emitHead * 2 >= emitTimestamps.length) {
      emitTimestamps = emitTimestamps.slice(emitHead);
      emitHead = 0;
    }
    return emitTimestamps.length - emitHead;
  };

  const emitTracked = (envelope: SystemEventEnvelope): void => {
    const timestamp = now();
    emittedEnvelopes += 1;
    emitTimestamps.push(timestamp);
    const rate = pruneRateWindow(timestamp);
    if (rate > peakRatePerSec) {
      peakRatePerSec = rate;
    }
    emitEvent(envelope);
  };

  const currentWindowMs = (): number => {
    const rate = pruneRateWindow(now());
    return rate >= highRateThresholdPerSec ? maxWindowMs : baseWindowMs;
  };

  const clearTimer = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const clear = (): void => {
    clearTimer();
    batches = [];
    mainText = undefined;
    toolSlots.length = 0;
    childSlots.clear();
    bufferedChars = 0;
  };

  const flush = (): void => {
    const pending = batches;
    clear();
    if (pending.length === 0) return;
    flushes += 1;
    for (const batch of pending) {
      emitTracked(toEventEnvelope(toBatchedRuntimeEvent(batch), correlationId));
    }
  };

  const reserveChars = (length: number): void => {
    if (batches.length && bufferedChars + length > maxBatchChars) {
      capFlushes += 1;
      flush();
    }
  };

  const append = (batch: PendingStreamBatch, delta: string): void => {
    if (delta) batch.chunks.push(delta);
    bufferedChars += delta.length;
    if (bufferedChars >= maxBatchChars || batches.length >= maxPendingSlots) {
      capFlushes += 1;
      flush();
    } else if (timer === undefined) {
      timer = setTimeout(flush, currentWindowMs());
    }
  };

  const push = (event: AgentRuntimeEvent): void => {
    pushedEvents += 1;

    if (event.type === "agent.delta" || event.type === "agent.thinking_delta") {
      const { delta, messageId, runtime } = event.payload;
      reserveChars(delta.length);
      toolSlots.length = 0;
      if (mainText?.kind !== event.type || mainText.messageId !== messageId) {
        mainText = {
          kind: event.type,
          sessionId: event.sessionId,
          runId: event.runId,
          messageId,
          runtime,
          chunks: []
        };
        batches.push(mainText);
      }
      mainText.runtime = runtime;
      append(mainText, delta);
      return;
    }

    if (event.type === "agent.tool_stream") {
      const payload = event.payload;
      reserveChars(payload.argumentsDelta.length);
      mainText = undefined;
      let slot =
        payload.phase === "start"
          ? undefined
          : toolSlots.findLast((candidate) =>
              payload.toolCallId && candidate.toolCallId
                ? candidate.toolCallId === payload.toolCallId
                : candidate.streamId === payload.streamId
            );
      if (payload.phase === "end" && (!slot || slot !== batches.at(-1))) {
        flush();
        emitTracked(toEventEnvelope(event, correlationId));
        return;
      }
      if (!slot) {
        slot = {
          kind: "agent.tool_stream",
          sessionId: event.sessionId,
          runId: event.runId,
          streamId: payload.streamId,
          phase: payload.phase,
          runtime: payload.runtime,
          chunks: []
        };
        batches.push(slot);
        toolSlots.push(slot);
      }
      slot.streamId = payload.streamId;
      slot.runtime = payload.runtime;
      if (payload.toolCallId) slot.toolCallId = payload.toolCallId;
      if (payload.toolName) slot.toolName = payload.toolName;
      if (payload.args !== undefined) slot.args = payload.args;
      if (payload.phase === "end") slot.phase = "end";
      append(slot, payload.argumentsDelta);
      if (payload.phase === "end") flush();
      return;
    }

    if (
      event.type === "subagent.activity" &&
      (event.payload.activity.type === "thinking_delta" ||
        event.payload.activity.type === "message_delta")
    ) {
      const { activity, ...rest } = event.payload;
      reserveChars(activity.delta.length);
      let slot = childSlots.get(rest.subagentRunId);
      if (
        slot?.activityType !== activity.type ||
        slot.payload.parentToolCallId !== rest.parentToolCallId
      ) {
        slot = {
          kind: "subagent.text_delta",
          sessionId: event.sessionId,
          runId: event.runId,
          payload: rest,
          activityType: activity.type,
          chunks: []
        };
        batches.push(slot);
        childSlots.set(rest.subagentRunId, slot);
      }
      slot.payload = rest;
      append(slot, activity.delta);
      return;
    }

    flush();
    emitTracked(toEventEnvelope(event, correlationId));
  };

  const getStats = (): StreamBatcherStats => ({
    pushedEvents,
    emittedEnvelopes,
    flushes,
    capFlushes,
    currentRatePerSec: pruneRateWindow(now()),
    peakRatePerSec
  });

  return { push, flush, clear, getStats };
}

export interface StreamedRun {
  runId: string;
  sessionId: string;
  runtime: AgentRuntimeRef;
  promptRequestId: string;
}

export interface RunAdmissionError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

/**
 * Active runs of the Agent Utility for every domain: one run per session,
 * a shared capacity limit, aborts, and forwarding of runtime events.
 */
export class AgentRunRegistry {
  private readonly streams = new Set<Promise<void>>();
  private readonly terminalRuns = new Set<string>();
  private readonly sessionRuns = new Map<string, string>();
  private readonly controllers = new Map<
    string,
    { controller: AbortController; remote: boolean }
  >();
  private readonly extrasRuns = new Set<string>();

  activeRun(sessionId: string): string | undefined {
    return this.sessionRuns.get(sessionId);
  }

  isExtrasRun(runId: string): boolean {
    return this.extrasRuns.has(runId);
  }

  admissionError(
    sessionId: string,
    extras: boolean
  ): RunAdmissionError | undefined {
    const activeRunId = this.sessionRuns.get(sessionId);
    if (activeRunId) {
      return {
        code: "agent.session_busy",
        message: "当前会话已有一轮智能体运行尚未结束。",
        details: { activeRunId }
      };
    }
    if (this.streams.size >= MAX_ACTIVE_RUNS) {
      return {
        code: "agent.capacity_reached",
        message: "本地智能体并发运行数量已达到上限。"
      };
    }
    if (extras && this.extrasRuns.size >= MAX_ACTIVE_EXTRAS_RUNS) {
      return {
        code: "agent.extras_capacity_reached",
        message: "更多功能同时运行的分析数量已达到上限，请等待其他分析完成。"
      };
    }
    return undefined;
  }

  begin(
    sessionId: string,
    extras: boolean,
    remote = false
  ): { runId: string; signal: AbortSignal } {
    const runId = createId("run");
    const controller = new AbortController();
    this.sessionRuns.set(sessionId, runId);
    this.controllers.set(runId, { controller, remote });
    if (extras) this.extrasRuns.add(runId);
    return { runId, signal: controller.signal };
  }

  abort(
    sessionId: string,
    runId: string
  ): boolean | "pendingRemoteConfirmation" {
    const run = this.controllers.get(runId);
    if (this.sessionRuns.get(sessionId) !== runId || !run) return false;
    run.controller.abort();
    return run.remote ? "pendingRemoteConfirmation" : true;
  }

  stream(
    run: StreamedRun,
    events: AsyncIterable<AgentRuntimeEvent>,
    correlationId: string,
    emitEvent: (event: SystemEventEnvelope) => void
  ): void {
    const stream = (async () => {
      const batcher = createStreamEventBatcher(correlationId, emitEvent);
      try {
        // Let the command handler post its acceptance before restoration can
        // issue authorized Core reads. Main binds the run when it receives it.
        await new Promise<void>((resolve) => setImmediate(resolve));
        for await (const event of events) {
          if (this.terminalRuns.has(run.runId)) {
            continue;
          }
          batcher.push(event);
          if (
            event.type === "agent.completed" ||
            event.type === "agent.error"
          ) {
            batcher.clear();
            this.terminalRuns.add(run.runId);
          }
        }
        if (!this.terminalRuns.has(run.runId)) {
          batcher.flush();
        }
      } catch (error: unknown) {
        if (!this.terminalRuns.has(run.runId)) {
          batcher.flush();
          this.terminalRuns.add(run.runId);
          emitEvent(
            createEnvelope(
              "agent.error",
              {
                sessionId: run.sessionId,
                runId: run.runId,
                code: "agent.stream_failed",
                message:
                  error instanceof Error
                    ? error.message
                    : "Agent stream failed.",
                details: {
                  kind: error instanceof Error ? error.name : "unknown"
                },
                runtime: run.runtime
              },
              {
                id: createId("evt"),
                context: {
                  correlationId,
                  sessionId: run.sessionId,
                  runId: run.runId
                }
              }
            )
          );
        }
      } finally {
        batcher.clear();
        this.terminalRuns.delete(run.runId);
        this.controllers.delete(run.runId);
        this.extrasRuns.delete(run.runId);
        if (this.sessionRuns.get(run.sessionId) === run.runId) {
          this.sessionRuns.delete(run.sessionId);
        }
        emitEvent(
          createEnvelope(
            "agent.run_drained",
            {
              sessionId: run.sessionId,
              runId: run.runId,
              promptRequestId: run.promptRequestId
            },
            {
              id: createId("evt"),
              context: {
                correlationId,
                sessionId: run.sessionId,
                runId: run.runId
              }
            }
          )
        );
      }
    })();

    this.streams.add(stream);
    void stream.then(
      () => this.streams.delete(stream),
      () => this.streams.delete(stream)
    );
  }

  abortAll(): void {
    for (const { controller } of this.controllers.values()) {
      controller.abort();
    }
  }

  async shutdown(): Promise<void> {
    this.abortAll();
    if (this.streams.size === 0) {
      return;
    }
    await Promise.race([
      Promise.allSettled([...this.streams]),
      new Promise<void>((resolve) => setTimeout(resolve, 1_000))
    ]);
  }
}
