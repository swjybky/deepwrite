import type { AgentProviderRuntimeConfig } from "@deepwrite/contracts";
import { validateToolArguments, type JsonObject } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  documentExecutor,
  longTools,
  toolByName,
  twoWrittenChaptersIndex
} from "../long-agent-tools.test-support";
import type { AgentRuntimeEvent } from "../runtime-types";
import { AgentUserInputBroker } from "../user-input-broker";
import { defineTool, repairStructuredToolArguments } from "./define-tool";
import structuredToolArgumentVectors from "./fixtures/structured-tool-argument-vectors.json";
import { ConversationAgentCache } from "./run-agent";
import { AgentRunKernel } from "./run-kernel";

const runtimeConfig: AgentProviderRuntimeConfig = {
  id: "deepseek-test",
  label: "DeepSeek",
  provider: "deepseek",
  modelId: "deepseek-chat",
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

afterEach(() => vi.unstubAllGlobals());

describe("defineTool structured argument repair", () => {
  it.each(structuredToolArgumentVectors)(
    "matches the shared desktop/mobile repair vector: $name",
    ({ input, expected }) => {
      const schema = Type.Object({
        summary: Type.String(),
        documents: Type.Object({
          chapter_end_state: Type.String(),
          handoff: Type.String()
        })
      });
      expect(repairStructuredToolArguments(input, schema)).toEqual(expected);
    }
  );

  it("unwraps JSON-stringified objects and arrays without touching string fields", () => {
    const tool = defineTool({
      name: "demo",
      label: "Demo",
      description: "Test tool.",
      parameters: Type.Object(
        {
          summary: Type.String(),
          documents: Type.Optional(
            Type.Object(
              {
                chapter_end_state: Type.String(),
                characters: Type.Optional(
                  Type.Array(
                    Type.Object(
                      {
                        character_id: Type.String(),
                        current_state: Type.String()
                      },
                      { additionalProperties: false }
                    )
                  )
                )
              },
              { additionalProperties: false }
            )
          ),
          tags: Type.Optional(Type.Array(Type.String()))
        },
        { additionalProperties: false }
      ),
      execute: async () => ({
        content: [{ type: "text", text: "ok" }],
        details: {}
      })
    });

    const alreadyStructured = {
      summary: '{"literal":"must stay string"}',
      documents: {
        chapter_end_state: "[keep brackets]",
        characters: [{ character_id: "character_a", current_state: "ready" }]
      },
      tags: ["one"]
    };
    expect(tool.prepareArguments?.(alreadyStructured)).toBe(alreadyStructured);

    const stringified = {
      summary: '{"literal":"must stay string"}',
      documents: JSON.stringify({
        chapter_end_state: '{"scene":"still string"}',
        characters: JSON.stringify([
          JSON.stringify({
            character_id: "character_a",
            current_state: "ready"
          })
        ])
      }),
      tags: JSON.stringify(["one", "two"])
    };
    const prepared = tool.prepareArguments?.(stringified);
    const validated = validateToolArguments(tool, {
      type: "toolCall",
      id: "call_1",
      name: "demo",
      arguments: prepared as JsonObject
    });
    expect(validated).toEqual({
      summary: '{"literal":"must stay string"}',
      documents: {
        chapter_end_state: '{"scene":"still string"}',
        characters: [{ character_id: "character_a", current_state: "ready" }]
      },
      tags: ["one", "two"]
    });

    const doubleEncoded = {
      summary: "ok",
      documents: JSON.stringify(
        JSON.stringify({ chapter_end_state: "double encoded" })
      )
    };
    expect(tool.prepareArguments?.(doubleEncoded)).toEqual({
      summary: "ok",
      documents: { chapter_end_state: "double encoded" }
    });

    const malformed = {
      summary: "ok",
      documents: "{not valid json"
    };
    expect(tool.prepareArguments?.(malformed)).toBe(malformed);
    expect(() =>
      validateToolArguments(tool, {
        type: "toolCall",
        id: "call_2",
        name: "demo",
        arguments: tool.prepareArguments?.(malformed) as JsonObject
      })
    ).toThrow(/documents/u);
  });

  it("accepts JSON-stringified documents in propose_continuity_commit through AgentRunKernel", async () => {
    const index = twoWrittenChaptersIndex();
    const chapter = index.chapters[0]!;
    const tools = longTools({
      index,
      executor: documentExecutor(index, { [chapter.body.id]: "第一章正文。" }),
      activeChapterCardId: "chapter_one"
    });
    const commitTool = toolByName(tools, "propose_continuity_commit");

    const toolArgs = JSON.stringify({
      chapter_card_id: "chapter_one",
      summary: "归档第一章",
      foreshadowing_touchpoint_decisions: "[]",
      documents: JSON.stringify({
        chapter_end_state: "主角进入城门。",
        handoff: "下一章从客栈接续。",
        characters: JSON.stringify([
          {
            character_id: "character_alice",
            current_state: "身在城门",
            history: "第一章抵达城门"
          }
        ])
      })
    });
    const replies = [
      sse(
        {
          tool_calls: [
            {
              index: 0,
              id: "call_commit_1",
              type: "function",
              function: {
                name: "propose_continuity_commit",
                arguments: toolArgs
              }
            }
          ]
        },
        "tool_calls"
      ),
      sse({ content: "已提交合并连续性提案。" }, "stop")
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => replies.shift()!)
    );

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

    const events: AgentRuntimeEvent[] = [];
    for await (const event of kernel.run({
      target: {
        runId: "run_commit_str",
        sessionId: "session_commit_str",
        runtimeConfig,
        promptLocale: "zh-CN"
      },
      eventSource: {
        runId: "run_commit_str",
        sessionId: "session_commit_str"
      },
      agentKey: "conversation",
      portableToolSchemaProfile: "default",
      build: () => ({ systemPrompt: "写作助手。", tools: [commitTool] }),
      userMessageContent: () => "归档第一章",
      fauxResponses: () => []
    })) {
      events.push(event);
    }

    const proposal = events.find(
      (event) => event.type === "long.ledger_commit_proposal"
    );
    expect(proposal).toMatchObject({
      type: "long.ledger_commit_proposal",
      payload: {
        summary: "归档第一章",
        files: expect.any(Array)
      }
    });
  });
});
