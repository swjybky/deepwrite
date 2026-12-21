import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentProviderRuntimeConfig } from "@deepwrite/contracts";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import {
  createAssistantMessageEventStream,
  normalizeContext,
  type AssistantMessage,
  type Model
} from "@earendil-works/pi-ai";
import * as provider from "./provider-runtime";
import { PiAgentRuntimeAdapter } from "./adapter";
import type { AgentRuntimeEvent } from "./runtime-types";
import { DEFAULT_SUBAGENT_FIRST_CONTENT_TIMEOUT_MS } from "./subagent-request-watchdog";
import { shortProfile, shortWorkspace } from "./short-agent-tools.test-support";

const model: Model<"openai-completions"> = {
  id: "test-model",
  name: "Test",
  provider: "custom",
  api: "openai-completions",
  baseUrl: "https://provider.example.test/v1",
  reasoning: false,
  input: ["text"],
  contextWindow: 16000,
  maxTokens: 2000,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
};
const config: AgentProviderRuntimeConfig = {
  id: "test-config",
  label: "Test",
  provider: "custom",
  modelId: model.id,
  api: model.api,
  baseUrl: model.baseUrl,
  reasoning: false,
  defaultThinkingLevel: "off",
  thinkingLevelOptions: ["off"],
  temperatureOptions: [0, 0.5, 1],
  apiKey: "invalid-test-key"
};
function message(content: AssistantMessage["content"]): AssistantMessage {
  return {
    role: "assistant",
    content,
    api: model.api,
    provider: model.provider,
    model: model.id,
    timestamp: Date.now(),
    stopReason: content.some((part) => part.type === "toolCall")
      ? "toolUse"
      : "stop",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
    }
  };
}
function finish(
  stream: ReturnType<typeof createAssistantMessageEventStream>,
  text: string
) {
  stream.push({
    type: "done",
    reason: "stop",
    message: message([{ type: "text", text }])
  });
}
async function harness(
  options: { hangParent?: boolean; idleTimeoutMs?: number } = {}
) {
  const { hangParent = false, idleTimeoutMs } = options;
  vi.useFakeTimers();
  const childStream = createAssistantMessageEventStream();
  let parentCalls = 0;
  const parentStream: StreamFn = (_model, _context, options) => {
    parentCalls += 1;
    const stream = createAssistantMessageEventStream();
    if (parentCalls === 1) {
      stream.push({
        type: "done",
        reason: "toolUse",
        message: message([
          {
            type: "toolCall",
            id: "spawn-1",
            name: "spawn_subagent",
            arguments: { subagent_id: "writer", task: "写测试小节" }
          }
        ])
      });
    } else if (!hangParent) finish(stream, "主任务完成");
    else
      options?.signal?.addEventListener(
        "abort",
        () => {
          stream.push({
            type: "error",
            reason: "aborted",
            error: {
              ...message([]),
              stopReason: "aborted",
              errorMessage: "Fixture transport aborted"
            }
          });
        },
        { once: true }
      );
    return stream;
  };
  vi.spyOn(provider, "buildWorkspaceProviderRuntimes").mockReturnValue({
    model,
    streamFn: (requestModel, context, options) =>
      parentStream(requestModel, normalizeContext(context), options),
    spawnStreamFn: (_model, _context, options) => {
      options?.signal?.addEventListener(
        "abort",
        () => {
          childStream.push({
            type: "error",
            reason: "aborted",
            error: {
              ...message([]),
              stopReason: "aborted",
              errorMessage: "Fixture child transport aborted"
            }
          });
        },
        { once: true }
      );
      return childStream;
    }
  });
  const controller = new AbortController();
  const runtime = new PiAgentRuntimeAdapter({
    ...(idleTimeoutMs !== undefined ? { idleTimeoutMs } : {}),
    retryPolicy: { delaysMs: [] }
  });
  const events: AgentRuntimeEvent[] = [];
  const done = (async () => {
    for await (const event of runtime.start({
      runId: "run-test",
      sessionId: "session-test",
      prompt: "委派测试",
      runtimeConfig: config,
      signal: controller.signal,
      agentProfile: shortProfile(),
      workspaceContext: { shortWorkspace: shortWorkspace() },
      subagentDefinitions: [
        {
          id: "writer",
          name: "写手",
          description: "写作",
          systemPrompt: "完成写作",
          enabled: true,
          agentMode: "standard",
          modelMode: "inherit"
        }
      ]
    }))
      events.push(event);
  })();
  await vi.advanceTimersByTimeAsync(0);
  expect(events.some((event) => event.type === "subagent.started")).toBe(true);
  return { childStream, controller, events, done };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("parent waiting for a silent subagent", () => {
  it("waits beyond parent idle timeout and delivers the child result before the parent completes", async () => {
    const run = await harness({ idleTimeoutMs: 60_000 });
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(run.events.some((event) => event.type === "agent.error")).toBe(
      false
    );
    finish(run.childStream, "子任务完成");
    await run.done;
    const terminals = run.events.filter((event) =>
      ["subagent.completed", "agent.completed", "agent.error"].includes(
        event.type
      )
    );
    expect(terminals.map((event) => event.type)).toEqual([
      "subagent.completed",
      "agent.completed"
    ]);
    expect(terminals[0]).toMatchObject({
      payload: { status: "completed", summary: "子任务完成" }
    });
  });

  it("enforces the child's default first-content watchdog when the child model stays silent", async () => {
    const run = await harness();
    await vi.advanceTimersByTimeAsync(
      DEFAULT_SUBAGENT_FIRST_CONTENT_TIMEOUT_MS
    );
    await run.done;
    expect(
      run.events.filter((event) => event.type === "subagent.completed")
    ).toEqual([
      expect.objectContaining({
        payload: expect.objectContaining({
          status: "error",
          errorMessage: `Model first-content timeout (${DEFAULT_SUBAGENT_FIRST_CONTENT_TIMEOUT_MS} ms)`
        })
      })
    ]);
  });

  it("still enforces the child's sixty-minute hard deadline while the child keeps streaming", async () => {
    const run = await harness();
    const partial = message([{ type: "text", text: "持续生成中" }]);
    for (let step = 0; step < 15; step += 1) {
      await vi.advanceTimersByTimeAsync(4 * 60_000);
      if (step < 14) {
        run.childStream.push({
          type: "thinking_delta",
          contentIndex: 0,
          delta: ".",
          partial
        });
      }
    }
    await run.done;
    expect(
      run.events.filter((event) => event.type === "subagent.completed")
    ).toEqual([
      expect.objectContaining({
        payload: expect.objectContaining({
          status: "error",
          errorMessage: "子智能体超过 3600 秒硬截止时间，运行已终止。"
        })
      })
    ]);
  });

  it("allows manual cancellation while the child is silent", async () => {
    const run = await harness({ idleTimeoutMs: 60_000 });
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    run.controller.abort();
    await run.done;
    expect(
      run.events.filter((event) => event.type === "subagent.completed")
    ).toHaveLength(1);
    expect(
      run.events.find((event) => event.type === "subagent.completed")
    ).toMatchObject({
      payload: { status: "aborted", errorMessage: "智能体运行已中止。" }
    });
    expect(run.events.at(-1)).toMatchObject({
      type: "agent.error",
      payload: { code: "pi_agent.aborted" }
    });
  });

  it("restores the parent's idle timeout after the child finishes", async () => {
    const run = await harness({ hangParent: true, idleTimeoutMs: 60_000 });
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    finish(run.childStream, "子任务完成");
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(60_000);
    await run.done;
    expect(run.events.at(-1)).toMatchObject({
      type: "agent.error",
      payload: { code: "pi_agent.idle_timeout" }
    });
    expect(
      run.events.filter((event) => event.type === "subagent.completed")
    ).toHaveLength(1);
  });
});
