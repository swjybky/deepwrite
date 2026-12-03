import { expect, it } from "vitest";
import {
  AGENT_STREAM_BATCH_WINDOW_MS,
  AgentRunRegistry
} from "./agent-run-registry";
import type { AgentRuntimeEvent } from "@deepwrite/pi-runtime-adapter";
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
