import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { SubagentActivity } from "@deepwrite/contracts";
import { Type } from "typebox";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildProviderRuntime } from "./provider-runtime";
import { buildSpawnSubagentTool } from "./subagent-runtime";
import type { SubagentToolDetails } from "./subagent-types";

type ModelCall = Extract<SubagentActivity, { type: "model_call" }>["call"];
interface WireMessage {
  role: string;
  content?: string | null;
  tool_calls?: { function: { name: string; arguments: string } }[];
}

function sse(delta: object, finishReason: string) {
  const chunk = (choice: object) =>
    `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, ...choice }] })}\n\n`;
  return new Response(
    `${chunk({ delta, finish_reason: null })}${chunk({ delta: {}, finish_reason: finishReason })}data: [DONE]\n\n`,
    { headers: { "content-type": "text/event-stream" } }
  );
}
const call = (id: string, args: string) => ({
  role: "assistant",
  tool_calls: [
    {
      index: 0,
      id,
      type: "function",
      function: { name: "submit_items", arguments: args }
    }
  ]
});

afterEach(() => vi.unstubAllGlobals());

/** One child against an OpenAI-compatible endpoint that replays `replies`. */
async function runChild(replies: Response[]) {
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
  const runtime = buildProviderRuntime({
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
  });
  const saved: string[] = [];
  const submit: AgentTool = {
    name: "submit_items",
    label: "提交",
    description: "测试提交工具。",
    parameters: Type.Object({ items: Type.Array(Type.String()) }),
    execute: async (_id, params) => {
      saved.push(...(params as { items: string[] }).items);
      return { content: [{ type: "text", text: "已保存" }], details: {} };
    }
  };
  const calls: ModelCall[] = [];
  const spawn = buildSpawnSubagentTool({
    parentSessionId: "parent-session",
    model: runtime.model,
    streamFn: runtime.streamFn,
    thinkingLevel: "off",
    definitions: [
      {
        id: "reader",
        name: "通读员",
        description: "通读。",
        systemPrompt: "通读。",
        enabled: true,
        modelMode: "inherit"
      }
    ],
    buildChildTools: () => [submit],
    retryPolicy: { delaysMs: [] }
  })!;
  const result = await spawn.execute(
    "parent-call",
    { subagent_id: "reader", task: "通读" } as never,
    undefined,
    (update) => {
      const details = update.details as SubagentToolDetails;
      if (
        details.kind === "subagent-progress" &&
        details.progress.type === "activity" &&
        details.progress.activity.type === "model_call"
      )
        calls.push(details.progress.activity.call);
    }
  );
  const text = result.content.find((item) => item.type === "text");
  return {
    text: text?.type === "text" ? text.text : "",
    requests,
    saved,
    finished: calls.filter(({ status }) => status !== "running")
  };
}

describe("subagent calls with malformed arguments", () => {
  it("shows the model what it sent instead of an empty call", async () => {
    const broken = `{"items":["他称之为"血玄功"的秘法"]}`;
    const child = await runChild([
      sse(call("call_1", broken), "tool_calls"),
      sse(call("call_2", `{"items":["他称之为“血玄功”的秘法"]}`), "tool_calls"),
      sse({ role: "assistant", content: "已提交。" }, "stop")
    ]);
    expect(child.text).toBe("已提交。");
    expect(child.saved).toEqual(["他称之为“血玄功”的秘法"]);

    const retry = child.requests[1]!;
    expect(retry.some(({ tool_calls }) => tool_calls)).toBe(false);
    expect(retry.at(-1)).toMatchObject({ role: "user" });
    expect(retry.at(-1)!.content).toContain("参数不是有效的 JSON");
    expect(retry.at(-1)!.content).toContain(broken);
    // A valid call stays in the history as usual.
    expect(child.requests[2]!.at(-2)!.tool_calls).toHaveLength(1);
    expect(child.requests[2]!.at(-1)).toMatchObject({
      role: "tool",
      content: "已保存"
    });
  });

  it("records tools, outcomes and provider errors without their content", async () => {
    const child = await runChild([
      sse(call("call_1", `{"items":["雨夜"铜铃"]}`), "tool_calls"),
      sse(call("call_2", "{}"), "tool_calls"),
      sse(call("call_3", `{"items":["雨夜里的铜铃"]}`), "tool_calls"),
      new Response(
        JSON.stringify({
          error: {
            message: "Rejected “雨夜里的铜铃” for api_key=sk-secret12345",
            type: "invalid_request_error"
          }
        }),
        { status: 400, headers: { "content-type": "application/json" } }
      )
    ]);
    expect(child.finished).toMatchObject([
      { toolCalls: [{ name: "submit_items", errorCode: "invalid_json" }] },
      { toolCalls: [{ name: "submit_items" }] },
      {
        toolCalls: [{ name: "submit_items" }],
        toolResults: [
          {
            name: "submit_items",
            status: "error",
            errorCode: "invalid_arguments"
          }
        ]
      },
      {
        status: "error",
        errorCode: "http_400",
        errorMessage: expect.stringContaining("Rejected"),
        toolResults: [{ name: "submit_items", status: "ok" }]
      }
    ]);
    expect(child.finished[0]!.inputSummary).toMatchObject({
      toolCount: 1,
      systemPromptChars: expect.any(Number)
    });
    expect(child.finished[0]!.inputSummary!.systemPromptChars).toBeGreaterThan(
      0
    );
    const log = JSON.stringify(child.finished);
    expect(log).not.toContain("铜铃");
    expect(log).not.toContain("sk-secret12345");
  });
});
