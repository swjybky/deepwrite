import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentToolResult, StreamFn } from "@earendil-works/pi-agent-core";
import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type Model
} from "@earendil-works/pi-ai";
import { createSubagentRequestWatchdog } from "./subagent-request-watchdog";
import {
  buildSpawnSubagentTool,
  isSubagentToolProgressDetails,
  type RuntimeSubagentDefinition,
  type SubagentToolDetails
} from "./subagent-runtime";

const testModel: Model<"openai-completions"> = {
  id: "watchdog-test-model",
  name: "Watchdog Test Model",
  api: "openai-completions",
  provider: "custom",
  baseUrl: "https://provider.example.test/v1",
  reasoning: false,
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 16_000,
  maxTokens: 1_000
};

const emptyUsage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
};

function assistantMessage(
  stopReason: AssistantMessage["stopReason"],
  text: string,
  errorMessage?: string
): AssistantMessage {
  return {
    role: "assistant",
    content: text ? [{ type: "text", text }] : [],
    api: testModel.api,
    provider: testModel.provider,
    model: testModel.id,
    usage: emptyUsage,
    stopReason,
    ...(errorMessage ? { errorMessage } : {}),
    timestamp: Date.now()
  };
}

const writer: RuntimeSubagentDefinition = {
  id: "writer",
  name: "写手",
  description: "写正文。",
  systemPrompt: "执行任务。",
  enabled: true,
  modelMode: "inherit"
};

afterEach(() => {
  vi.useRealTimers();
});

const emptyContext = { messages: [] } as unknown as Parameters<StreamFn>[1];

describe("subagent request watchdog", () => {
  it("aborts a silent request at first-content timeout and records elapsedMs", async () => {
    vi.useFakeTimers();
    let seenSignal: AbortSignal | undefined;
    const source: StreamFn = (_model, _context, options) => {
      seenSignal = options?.signal;
      return new Promise(() => {});
    };
    const watchdog = createSubagentRequestWatchdog(source, {
      firstContentTimeoutMs: 1_500,
      idleTimeoutMs: 5_000
    });

    const stream = await watchdog.streamFn(testModel, emptyContext, {});
    const eventsPromise = (async () => {
      const collected = [];
      for await (const event of stream) collected.push(event);
      return collected;
    })();

    await vi.advanceTimersByTimeAsync(1_499);
    expect(seenSignal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const events = await eventsPromise;

    expect(seenSignal?.aborted).toBe(true);
    expect(events).toEqual([
      expect.objectContaining({
        type: "error",
        error: expect.objectContaining({
          stopReason: "error",
          errorMessage: "Model first-content timeout (1500 ms)"
        })
      })
    ]);
    expect(watchdog.lastElapsedMs()).toBe(1_500);
  });

  it("lets a slow reasoning model take several minutes before its first token by default", async () => {
    vi.useFakeTimers();
    const raw = createAssistantMessageEventStream();
    const watchdog = createSubagentRequestWatchdog(() => raw);
    const stream = await watchdog.streamFn(testModel, emptyContext, {});
    const eventsPromise = (async () => {
      const collected = [];
      for await (const event of stream) collected.push(event);
      return collected;
    })();

    await vi.advanceTimersByTimeAsync(8 * 60_000);
    const done = assistantMessage("stop", "完成");
    raw.push({ type: "done", reason: "stop", message: done });
    const events = await eventsPromise;
    expect(events.at(-1)).toMatchObject({ type: "done" });
  });

  it("switches to idle timeout after first content and resets on new deltas", async () => {
    vi.useFakeTimers();
    const raw = createAssistantMessageEventStream();
    const source: StreamFn = () => raw;
    const watchdog = createSubagentRequestWatchdog(source, {
      firstContentTimeoutMs: 1_000,
      idleTimeoutMs: 2_000
    });

    const stream = await watchdog.streamFn(testModel, emptyContext, {});
    const eventsPromise = (async () => {
      const collected = [];
      for await (const event of stream) collected.push(event);
      return collected;
    })();

    const partial = assistantMessage("stop", "开");
    await vi.advanceTimersByTimeAsync(600);
    // Start event alone does not reset the first-content budget.
    raw.push({ type: "start", partial });
    raw.push({
      type: "text_delta",
      contentIndex: 0,
      delta: "开",
      partial
    });
    await vi.advanceTimersByTimeAsync(1_500);
    raw.push({
      type: "text_delta",
      contentIndex: 0,
      delta: "头",
      partial
    });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(watchdog.lastElapsedMs()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);

    const events = await eventsPromise;
    expect(events.at(-1)).toMatchObject({
      type: "error",
      error: {
        stopReason: "error",
        errorMessage: "Model idle timeout (2000 ms)"
      }
    });
    expect(watchdog.lastElapsedMs()).toBe(4_100);
  });

  it("wires watchdog elapsedMs and 524 handling into subagent lifecycle", async () => {
    let clock = 10_000;
    let calls = 0;
    const html524 =
      "<!DOCTYPE html><html><head><title>relay.example.com | 524: A timeout occurred</title></head><body>Cloudflare 524</body></html>";
    const streamFn: StreamFn = () => {
      calls += 1;
      clock += 120_000;
      const stream = createAssistantMessageEventStream();
      stream.push({
        type: "error",
        reason: "error",
        error: assistantMessage("error", "", html524)
      });
      return stream;
    };
    const tool = buildSpawnSubagentTool({
      parentSessionId: "session_524",
      model: testModel,
      thinkingLevel: "off",
      streamFn,
      definitions: [writer],
      buildChildTools: () => [],
      requestTimeouts: { now: () => clock },
      retryPolicy: {
        delaysMs: [0, 0, 0, 0, 0],
        sleep: async () => {},
        now: () => clock
      }
    });
    const updates: AgentToolResult<SubagentToolDetails>[] = [];
    const result = await tool!.execute(
      "call_524",
      { tasks: [{ subagent_id: "writer", task: "写一章" }] },
      undefined,
      (update) => updates.push(update)
    );

    expect(calls).toBe(2);
    const retryUpdate = updates.find(
      (update) =>
        isSubagentToolProgressDetails(update.details) &&
        update.details.progress.type === "activity" &&
        update.details.progress.activity.type === "retry_scheduled"
    );
    expect(retryUpdate?.content[0]).toEqual({
      type: "text",
      text: "子智能体遇到中转网关超时（HTTP 524），将重试 1 次。"
    });
    const text =
      result.content[0]?.type === "text" ? result.content[0].text : "";
    expect(text).toContain("HTTP 524");
    expect(text).not.toContain("<!DOCTYPE html>");
  });

  it("uses request watchdog elapsedMs to cap long 504 subagent retries to once", async () => {
    let clock = 0;
    let calls = 0;
    const streamFn: StreamFn = () => {
      calls += 1;
      clock += 75_000;
      const stream = createAssistantMessageEventStream();
      stream.push({
        type: "error",
        reason: "error",
        error: assistantMessage("error", "", "504 Gateway Timeout")
      });
      return stream;
    };
    const tool = buildSpawnSubagentTool({
      parentSessionId: "session_504",
      model: testModel,
      thinkingLevel: "off",
      streamFn,
      definitions: [writer],
      buildChildTools: () => [],
      requestTimeouts: { now: () => clock },
      retryPolicy: {
        delaysMs: [0, 0, 0, 0, 0],
        sleep: async () => {},
        now: () => clock
      }
    });
    await tool!.execute("call_504", {
      tasks: [{ subagent_id: "writer", task: "写一章" }]
    });
    expect(calls).toBe(2);
  });
});
