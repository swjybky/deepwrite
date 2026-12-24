import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { AgentProviderRuntimeConfig } from "@deepwrite/contracts";
import { Type } from "typebox";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentRuntimeEvent } from "../runtime-types";
import { AgentUserInputBroker } from "../user-input-broker";
import { ConversationAgentCache } from "./run-agent";
import { AgentRunKernel } from "./run-kernel";

interface WireMessage {
  role: string;
  content?: unknown;
  tool_calls?: { function: { name: string; arguments: string } }[];
}

const runtimeConfig: AgentProviderRuntimeConfig = {
  id: "deepseek-test",
  label: "DeepSeek",
  provider: "deepseek",
  modelId: "deepseek-flash",
  api: "openai-completions",
  baseUrl: "https://example.test/v1",
  apiKey: "test-key",
  reasoning: false,
  defaultThinkingLevel: "off",
  thinkingLevelOptions: ["off"],
  temperatureOptions: [0.1, 0.7, 1]
};

function sse(delta: object, finishReason: string) {
  const chunk = (choice: object) =>
    `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, ...choice }] })}\n\n`;
  return new Response(
    `${chunk({ delta: { role: "assistant", ...delta }, finish_reason: null })}${chunk({ delta: {}, finish_reason: finishReason })}data: [DONE]\n\n`,
    { headers: { "content-type": "text/event-stream" } }
  );
}
const say = (content: string) => sse({ content }, "stop");
const call = (args: string, extra: object = {}) =>
  sse(
    {
      ...extra,
      tool_calls: [
        {
          index: 0,
          // Some compatible endpoints number calls per reply, so ids repeat.
          id: "call_0",
          type: "function",
          function: { name: "save_note", arguments: args }
        }
      ]
    },
    "tool_calls"
  );

/** One cached main conversation against an endpoint that replays `replies`. */
function conversation(replies: Response[]) {
  const requests: WireMessage[][] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const body =
        input instanceof Request ? await input.text() : String(init?.body);
      requests.push((JSON.parse(body) as { messages: WireMessage[] }).messages);
      return replies.shift()!;
    })
  );
  const saved: string[] = [];
  const tool: AgentTool = {
    name: "save_note",
    label: "保存",
    description: "测试保存工具。",
    parameters: Type.Object({ text: Type.String() }),
    execute: async (_id, params) => {
      saved.push((params as { text: string }).text);
      return { content: [{ type: "text", text: "已保存" }], details: {} };
    }
  };
  const kernel = new AgentRunKernel({
    agents: new ConversationAgentCache(new Map(), {}),
    userInputBroker: new AgentUserInputBroker(),
    idleTimeoutMs: 0,
    tokensPerSecond: 0,
    evaluationMode: false,
    retryPolicy: { delaysMs: [] },
    describe: () => ({
      mode: "provider",
      provider: runtimeConfig.provider,
      model: runtimeConfig.modelId
    })
  });
  const send = async (
    runId: string,
    prompt: string,
    promptLocale: "zh-CN" | "en-US" = "zh-CN"
  ) => {
    const events: AgentRuntimeEvent[] = [];
    for await (const event of kernel.run({
      target: { runId, sessionId: "session", runtimeConfig, promptLocale },
      eventSource: { runId, sessionId: "session" },
      agentKey: "conversation",
      portableToolSchemaProfile: "default",
      build: () => ({ systemPrompt: "写作助手。", tools: [tool] }),
      userMessageContent: () => prompt,
      fauxResponses: () => []
    }))
      events.push(event);
    return events.find((event) => event.type === "agent.completed")?.payload;
  };
  return { requests, saved, send };
}

const callsIn = (messages: WireMessage[]) =>
  messages.flatMap(({ tool_calls }) =>
    (tool_calls ?? []).map((item) => item.function.arguments)
  );

afterEach(() => vi.unstubAllGlobals());

describe("main conversation calls with malformed arguments", () => {
  const broken = `{"text":"他称之为"血玄功"的秘法"}`;
  const valid = `{"text":"他称之为“血玄功”的秘法"}`;

  it("shows the model what it sent instead of an empty call", async () => {
    const chat = conversation([
      call(broken, { content: "我来保存。" }),
      call(valid),
      say("已保存。"),
      say("不客气。")
    ]);
    expect(await chat.send("run_1", "保存笔记")).toMatchObject({
      content: "已保存。"
    });
    expect(chat.saved).toEqual(["他称之为“血玄功”的秘法"]);

    const retry = chat.requests[1]!;
    expect(callsIn(retry)).toEqual([]);
    expect(retry.at(-2)).toMatchObject({
      role: "assistant",
      content: "我来保存。"
    });
    expect(retry.at(-1)!.role).toBe("user");
    expect(retry.at(-1)!.content).toContain("参数不是有效的 JSON");
    expect(retry.at(-1)!.content).toContain(broken);

    expect(chat.requests[2]!.at(-1)).toMatchObject({
      role: "tool",
      content: "已保存"
    });

    // The next message reuses this conversation and stays free of it too.
    await chat.send("run_2", "谢谢", "en-US");
    const next = chat.requests[3]!;
    expect(callsIn(next).map((args) => JSON.parse(args))).toEqual([
      JSON.parse(valid)
    ]);
    expect(JSON.stringify(next)).toContain("arguments were not valid JSON");
    expect(next.at(-1)).toMatchObject({ role: "user", content: "谢谢" });
  });

  it("leaves no reply without content and no second user turn in a row", async () => {
    const chat = conversation([
      call(broken, { reasoning_content: "先想一下。" }),
      say("稍后再试。")
    ]);
    await chat.send("run_1", "保存笔记");
    const retry = chat.requests[1]!;
    expect(retry.map(({ role }) => role)).toEqual(["system", "user"]);
    expect(retry[1]!.content).toContain("保存笔记");
    expect(retry[1]!.content).toContain(broken);
  });

  it("keeps a call that was really empty", async () => {
    const chat = conversation([call("{}"), say("缺少内容。")]);
    await chat.send("run_1", "保存笔记");
    expect(callsIn(chat.requests[1]!)).toEqual(["{}"]);
    expect(chat.requests[1]!.at(-1)!.role).toBe("tool");
  });
});
