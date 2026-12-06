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

function createStreamEventBatcher(
  correlationId: string,
  emitEvent: (event: SystemEventEnvelope) => void,
  windowMs = AGENT_STREAM_BATCH_WINDOW_MS
) {
  let pending: PendingStreamBatch | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clearTimer = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const flush = (): void => {
    clearTimer();
    if (!pending) return;
    const batch = pending;
    pending = undefined;
    emitEvent(toEventEnvelope(toBatchedRuntimeEvent(batch), correlationId));
  };

  const schedule = (): void => {
    if (timer !== undefined) return;
    timer = setTimeout(flush, windowMs);
  };

  const clear = (): void => {
    clearTimer();
    pending = undefined;
  };

  const push = (event: AgentRuntimeEvent): void => {
    if (event.type === "agent.delta" || event.type === "agent.thinking_delta") {
      if (
        pending?.kind === event.type &&
        pending.messageId === event.payload.messageId
      ) {
        pending.chunks.push(event.payload.delta);
        pending.runtime = event.payload.runtime;
        schedule();
        return;
      }
      flush();
      pending = {
        kind: event.type,
        sessionId: event.sessionId,
        runId: event.runId,
        messageId: event.payload.messageId,
        runtime: event.payload.runtime,
        chunks: [event.payload.delta]
      };
      schedule();
      return;
    }

    if (event.type === "agent.tool_stream") {
      const payload = event.payload;
      const canMerge =
        pending?.kind === "agent.tool_stream" &&
        pending.phase !== "end" &&
        payload.phase !== "start" &&
        (payload.toolCallId
          ? pending.toolCallId
            ? pending.toolCallId === payload.toolCallId
            : pending.streamId === payload.streamId
          : pending.streamId === payload.streamId);
      if (canMerge && pending?.kind === "agent.tool_stream") {
        pending.chunks.push(payload.argumentsDelta);
        pending.streamId = payload.streamId;
        pending.runtime = payload.runtime;
        if (payload.toolCallId) pending.toolCallId = payload.toolCallId;
        if (payload.toolName) pending.toolName = payload.toolName;
        if (payload.args !== undefined) pending.args = payload.args;
        if (payload.phase === "end") {
          pending.phase = "end";
          flush();
          return;
        }
        schedule();
        return;
      }
      flush();
      if (payload.phase === "end") {
        emitEvent(toEventEnvelope(event, correlationId));
        return;
      }
      pending = {
        kind: "agent.tool_stream",
        sessionId: event.sessionId,
        runId: event.runId,
        streamId: payload.streamId,
        phase: payload.phase,
        runtime: payload.runtime,
        chunks: [payload.argumentsDelta],
        ...(payload.toolCallId ? { toolCallId: payload.toolCallId } : {}),
        ...(payload.toolName ? { toolName: payload.toolName } : {}),
        ...(payload.args !== undefined ? { args: payload.args } : {})
      };
      schedule();
      return;
    }

    if (
      event.type === "subagent.activity" &&
      (event.payload.activity.type === "thinking_delta" ||
        event.payload.activity.type === "message_delta")
    ) {
      const { activity, ...rest } = event.payload;
      if (
        pending?.kind === "subagent.text_delta" &&
        pending.activityType === activity.type &&
        pending.payload.subagentRunId === rest.subagentRunId &&
        pending.payload.parentToolCallId === rest.parentToolCallId
      ) {
        pending.chunks.push(activity.delta);
        pending.payload = rest;
        schedule();
        return;
      }
      flush();
      pending = {
        kind: "subagent.text_delta",
        sessionId: event.sessionId,
        runId: event.runId,
        payload: rest,
        activityType: activity.type,
        chunks: [activity.delta]
      };
      schedule();
      return;
    }

    flush();
    emitEvent(toEventEnvelope(event, correlationId));
  };

  return { push, flush, clear };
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
