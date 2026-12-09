import { describe, expect, it, vi } from "vitest";
import {
  AGENT_STREAM_BATCH_WINDOW_MS,
  AgentRunRegistry,
  createStreamEventBatcher
} from "./agent-run-registry";
import {
  AsyncEventQueue,
  type AgentRuntimeEvent
} from "@deepwrite/pi-runtime-adapter";
import type { SystemEventEnvelope } from "@deepwrite/contracts";

it("starts restoration after the acceptance can be posted to Main", async () => {
  const runs = new AgentRunRegistry();
  const { runId } = runs.begin("session", false);
  let accepted = false;
  let started = false;
  let observedAcceptance = false;
  async function* source(): AsyncIterable<AgentRuntimeEvent> {
    started = true;
    observedAcceptance = accepted;
    yield {
      type: "agent.error",
      runId,
      sessionId: "session",
      payload: {
        code: "test.complete",
        message: "Fixture complete",
        runtime: { mode: "local-faux", provider: "example", model: "test" }
      }
    };
  }
  runs.stream(
    {
      runId,
      sessionId: "session",
      promptRequestId: "command",
      runtime: { mode: "local-faux", provider: "example", model: "test" }
    },
    source(),
    "request",
    () => {}
  );
  expect(started).toBe(false);
  accepted = true;
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(started).toBe(true);
  expect(observedAcceptance).toBe(true);
  await runs.shutdown();
});

it("keeps the session after a terminal event until the execution iterator drains", async () => {
  const runs = new AgentRunRegistry();
  const { runId } = runs.begin("session", false);
  const runtime = {
    mode: "local-faux" as const,
    provider: "example",
    model: "test"
  };
  let releaseTool!: () => void;
  const tool = new Promise<void>((resolve) => {
    releaseTool = resolve;
  });
  const events: string[] = [];
  async function* source(): AsyncIterable<AgentRuntimeEvent> {
    yield {
      type: "agent.error",
      runId,
      sessionId: "session",
      payload: { code: "pi_agent.aborted", message: "中止", runtime }
    };
    await tool;
  }
  runs.stream(
    { runId, sessionId: "session", runtime, promptRequestId: "command" },
    source(),
    "correlation",
    (event) => events.push(event.type)
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(events).toEqual(["agent.error"]);
  expect(runs.admissionError("session", false)?.code).toBe(
    "agent.session_busy"
  );
  releaseTool();
  await runs.shutdown();
  expect(events).toEqual(["agent.error", "agent.run_drained"]);
  expect(runs.admissionError("session", false)).toBeUndefined();
});

it("micro-batches contiguous deltas and tool streams while flushing at boundaries", async () => {
  const runs = new AgentRunRegistry();
  const { runId } = runs.begin("session-batch", false);
  const runtime = {
    mode: "local-faux" as const,
    provider: "example",
    model: "test"
  };
  const emitted: SystemEventEnvelope[] = [];
  async function* source(): AsyncIterable<AgentRuntimeEvent> {
    yield {
      type: "agent.thinking_delta",
      runId,
      sessionId: "session-batch",
      payload: { messageId: "m1", delta: "先", runtime }
    };
    yield {
      type: "agent.thinking_delta",
      runId,
      sessionId: "session-batch",
      payload: { messageId: "m1", delta: "思考", runtime }
    };
    yield {
      type: "agent.delta",
      runId,
      sessionId: "session-batch",
      payload: { messageId: "m1", delta: "段落一", runtime }
    };
    yield {
      type: "agent.delta",
      runId,
      sessionId: "session-batch",
      payload: { messageId: "m1", delta: "继续", runtime }
    };
    await new Promise((resolve) =>
      setTimeout(resolve, AGENT_STREAM_BATCH_WINDOW_MS + 10)
    );
    yield {
      type: "agent.delta",
      runId,
      sessionId: "session-batch",
      payload: { messageId: "m1", delta: "下一帧", runtime }
    };
    yield {
      type: "agent.tool_stream",
      runId,
      sessionId: "session-batch",
      payload: {
        streamId: "s0",
        toolCallId: "t1",
        toolName: "write_draft_section",
        phase: "start",
        argumentsDelta: '{"text":"',
        runtime
      }
    };
    yield {
      type: "agent.tool_stream",
      runId,
      sessionId: "session-batch",
      payload: {
        streamId: "s0",
        toolCallId: "t1",
        toolName: "write_draft_section",
        phase: "delta",
        argumentsDelta: "正文一",
        runtime
      }
    };
    yield {
      type: "agent.tool_stream",
      runId,
      sessionId: "session-batch",
      payload: {
        streamId: "s0",
        toolCallId: "t1",
        toolName: "write_draft_section",
        phase: "delta",
        argumentsDelta: "正文二",
        runtime
      }
    };
    // Provider repeats streamId with a new toolCallId on start: must not merge.
    yield {
      type: "agent.tool_stream",
      runId,
      sessionId: "session-batch",
      payload: {
        streamId: "s0",
        toolCallId: "t2",
        toolName: "read_workspace_content",
        phase: "start",
        argumentsDelta: "{}",
        runtime
      }
    };
    yield {
      type: "agent.tool_stream",
      runId,
      sessionId: "session-batch",
      payload: {
        streamId: "s0",
        toolCallId: "t2",
        toolName: "read_workspace_content",
        phase: "end",
        argumentsDelta: "",
        args: {},
        runtime
      }
    };
    yield {
      type: "agent.completed",
      runId,
      sessionId: "session-batch",
      payload: { messageId: "m1", content: "段落一继续下一帧", runtime }
    };
  }

  await new Promise<void>((resolve) => {
    runs.stream(
      { runId, sessionId: "session-batch", runtime, promptRequestId: "cmd" },
      source(),
      "corr",
      (event) => {
        emitted.push(event);
        if (event.type === "agent.run_drained") resolve();
      }
    );
  });
  await runs.shutdown();

  expect(emitted.map((event) => event.type)).toEqual([
    "agent.thinking_delta",
    "agent.message_delta",
    "agent.message_delta",
    "tool.call_stream",
    "tool.call_stream",
    "agent.message_completed",
    "agent.run_drained"
  ]);
  expect(emitted[0]?.payload).toMatchObject({ delta: "先思考" });
  expect(emitted[1]?.payload).toMatchObject({ delta: "段落一继续" });
  expect(emitted[2]?.payload).toMatchObject({ delta: "下一帧" });
  expect(emitted[3]?.payload).toMatchObject({
    toolCallId: "t1",
    phase: "start",
    argumentsDelta: '{"text":"正文一正文二'
  });
  expect(emitted[4]?.payload).toMatchObject({
    toolCallId: "t2",
    phase: "end",
    argumentsDelta: "{}",
    args: {}
  });
});

describe("createStreamEventBatcher multi-slot coalescing & backpressure", () => {
  const runtime = {
    mode: "local-faux" as const,
    provider: "example",
    model: "test"
  };

  it("keeps thinking, response and tool steps in order within each participant", () => {
    const emitted: SystemEventEnvelope[] = [];
    const batcher = createStreamEventBatcher("corr", (event) =>
      emitted.push(event)
    );
    const run = { sessionId: "session", runId: "run" };
    const text = (
      type: "agent.delta" | "agent.thinking_delta",
      delta: string
    ) =>
      batcher.push({
        ...run,
        type,
        payload: { messageId: "m", runtime, delta }
      });
    const child = (type: "thinking_delta" | "message_delta", delta: string) =>
      batcher.push({
        ...run,
        type: "subagent.activity",
        payload: {
          subagentRunId: "child",
          subagentId: "agent",
          parentToolCallId: "spawn",
          name: "writer",
          runtime,
          activity: { type, delta }
        }
      });
    text("agent.thinking_delta", "A");
    child("thinking_delta", "1");
    text("agent.delta", "B");
    child("message_delta", "2");
    text("agent.thinking_delta", "C");
    child("thinking_delta", "3");
    batcher.push({
      ...run,
      type: "agent.tool_stream",
      payload: {
        streamId: "s",
        phase: "start",
        argumentsDelta: "{",
        runtime
      }
    });
    text("agent.thinking_delta", "D");
    batcher.flush();

    expect(
      emitted.map((event) =>
        event.type === "subagent.activity"
          ? event.payload.activity.type
          : event.type
      )
    ).toEqual([
      "agent.thinking_delta",
      "thinking_delta",
      "agent.message_delta",
      "message_delta",
      "agent.thinking_delta",
      "thinking_delta",
      "tool.call_stream",
      "agent.thinking_delta"
    ]);
  });

  it("preserves tool arguments when a provider omits the call id on an intermediate delta", () => {
    const emitted: SystemEventEnvelope[] = [];
    const batcher = createStreamEventBatcher("corr", (event) =>
      emitted.push(event)
    );
    const tool = (
      phase: "start" | "delta" | "end",
      argumentsDelta: string,
      toolCallId?: string
    ) =>
      batcher.push({
        sessionId: "session",
        runId: "run",
        type: "agent.tool_stream",
        payload: {
          streamId: "s",
          phase,
          argumentsDelta,
          runtime,
          ...(toolCallId ? { toolCallId } : {})
        }
      });
    tool("start", "{", "call");
    tool("delta", '"a":1');
    tool("end", "}", "call");
    expect(emitted.map((event) => event.payload)).toMatchObject([
      { phase: "end", toolCallId: "call", argumentsDelta: '{"a":1}' }
    ]);
  });

  it.each([false, true])(
    "emits child progress before a tool end (parallel tool: %s)",
    (parallel) => {
      const emitted: SystemEventEnvelope[] = [];
      const batcher = createStreamEventBatcher("corr", (event) =>
        emitted.push(event)
      );
      const tool = (
        phase: "start" | "end",
        argumentsDelta: string,
        toolCallId: string
      ) =>
        batcher.push({
          sessionId: "session",
          runId: "run",
          type: "agent.tool_stream",
          payload: {
            streamId: toolCallId,
            toolCallId,
            phase,
            argumentsDelta,
            runtime
          }
        });
      if (parallel) tool("start", "[", "other");
      tool("start", "{", "call");
      batcher.push({
        sessionId: "session",
        runId: "run",
        type: "subagent.activity",
        payload: {
          subagentRunId: "child",
          subagentId: "agent",
          parentToolCallId: "spawn",
          name: "writer",
          runtime,
          activity: { type: "message_delta", delta: "child progress" }
        }
      });
      tool("end", "}", "call");
      expect(emitted.map((event) => event.payload)).toMatchObject([
        ...(parallel
          ? [{ toolCallId: "other", phase: "start", argumentsDelta: "[" }]
          : []),
        { toolCallId: "call", phase: "start", argumentsDelta: "{" },
        { activity: { delta: "child progress" } },
        { toolCallId: "call", phase: "end", argumentsDelta: "}" }
      ]);
    }
  );

  it("flushes before two individually small fragments would exceed the character cap", () => {
    const emitted: SystemEventEnvelope[] = [];
    const batcher = createStreamEventBatcher(
      "corr",
      (event) => emitted.push(event),
      { maxBatchChars: 10 }
    );
    for (const delta of ["123456", "789012"]) {
      batcher.push({
        sessionId: "s",
        runId: "r",
        type: "agent.delta",
        payload: {
          messageId: "m",
          delta,
          runtime
        }
      });
    }
    batcher.flush();
    expect(emitted.map((event) => event.payload)).toMatchObject([
      { delta: "123456" },
      { delta: "789012" }
    ]);
  });

  it("coalesces interleaved main and multiple subagent deltas without premature flushes", () => {
    vi.useFakeTimers();
    try {
      const emitted: SystemEventEnvelope[] = [];
      const batcher = createStreamEventBatcher("corr-multi", (event) =>
        emitted.push(event)
      );

      batcher.push({
        type: "agent.delta",
        sessionId: "s1",
        runId: "r1",
        payload: { messageId: "m1", delta: "主1", runtime }
      });
      batcher.push({
        type: "subagent.activity",
        sessionId: "s1",
        runId: "r1",
        payload: {
          subagentRunId: "sub-a",
          subagentId: "subagent-a",
          parentToolCallId: "call-a",
          name: "writer-a",
          runtime,
          activity: { type: "message_delta", delta: "A1" }
        }
      });
      batcher.push({
        type: "subagent.activity",
        sessionId: "s1",
        runId: "r1",
        payload: {
          subagentRunId: "sub-b",
          subagentId: "subagent-b",
          parentToolCallId: "call-b",
          name: "writer-b",
          runtime,
          activity: { type: "message_delta", delta: "B1" }
        }
      });
      batcher.push({
        type: "agent.delta",
        sessionId: "s1",
        runId: "r1",
        payload: { messageId: "m1", delta: "主2", runtime }
      });
      batcher.push({
        type: "subagent.activity",
        sessionId: "s1",
        runId: "r1",
        payload: {
          subagentRunId: "sub-a",
          subagentId: "subagent-a",
          parentToolCallId: "call-a",
          name: "writer-a",
          runtime,
          activity: { type: "message_delta", delta: "A2" }
        }
      });
      batcher.push({
        type: "subagent.activity",
        sessionId: "s1",
        runId: "r1",
        payload: {
          subagentRunId: "sub-b",
          subagentId: "subagent-b",
          parentToolCallId: "call-b",
          name: "writer-b",
          runtime,
          activity: { type: "message_delta", delta: "B2" }
        }
      });

      expect(emitted).toHaveLength(0);
      vi.advanceTimersByTime(AGENT_STREAM_BATCH_WINDOW_MS);

      expect(emitted).toHaveLength(3);
      expect(emitted[0]?.payload).toMatchObject({ delta: "主1主2" });
      expect(emitted[1]?.payload).toMatchObject({
        subagentRunId: "sub-a",
        activity: { type: "message_delta", delta: "A1A2" }
      });
      expect(emitted[2]?.payload).toMatchObject({
        subagentRunId: "sub-b",
        activity: { type: "message_delta", delta: "B1B2" }
      });

      const stats = batcher.getStats();
      expect(stats.pushedEvents).toBe(6);
      expect(stats.emittedEnvelopes).toBe(3);
      expect(stats.flushes).toBe(1);
      expect(stats.peakRatePerSec).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("flushes immediately on per-window batch cap and stretches window under high IPC rate", () => {
    vi.useFakeTimers();
    try {
      let now = 10_000;
      const emitted: SystemEventEnvelope[] = [];
      const batcher = createStreamEventBatcher(
        "corr-cap",
        (event) => emitted.push(event),
        {
          windowMs: 16,
          maxWindowMs: 32,
          maxBatchChars: 10,
          highRateThresholdPerSec: 2,
          now: () => now
        }
      );

      batcher.push({
        type: "agent.delta",
        sessionId: "s1",
        runId: "r1",
        payload: { messageId: "m1", delta: "12345", runtime }
      });
      expect(emitted).toHaveLength(0);
      batcher.push({
        type: "agent.delta",
        sessionId: "s1",
        runId: "r1",
        payload: { messageId: "m1", delta: "67890", runtime }
      });
      // Reached maxBatchChars (10): flushed immediately.
      expect(emitted).toHaveLength(1);
      expect(batcher.getStats().capFlushes).toBe(1);

      // Push another cap flush to exceed highRateThresholdPerSec (2).
      batcher.push({
        type: "agent.delta",
        sessionId: "s1",
        runId: "r1",
        payload: { messageId: "m1", delta: "abcdefghij", runtime }
      });
      expect(emitted).toHaveLength(2);
      expect(batcher.getStats().currentRatePerSec).toBe(2);

      // Next small delta uses stretched 32ms window rather than 16ms.
      batcher.push({
        type: "agent.delta",
        sessionId: "s1",
        runId: "r1",
        payload: { messageId: "m1", delta: "x", runtime }
      });
      now += 16;
      vi.advanceTimersByTime(16);
      expect(emitted).toHaveLength(2);
      now += 16;
      vi.advanceTimersByTime(16);
      expect(emitted).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drains AsyncEventQueue in FIFO order across head compaction boundaries", async () => {
    const queue = new AsyncEventQueue<number>();
    for (let i = 0; i < 200; i += 1) {
      queue.push(i);
    }
    expect(queue.size).toBe(200);
    expect(queue.peakSize).toBe(200);
    queue.close();

    const drained: number[] = [];
    for await (const item of queue) {
      drained.push(item);
    }
    expect(drained).toHaveLength(200);
    expect(drained[0]).toBe(0);
    expect(drained[199]).toBe(199);
    expect(queue.size).toBe(0);
  });
});
