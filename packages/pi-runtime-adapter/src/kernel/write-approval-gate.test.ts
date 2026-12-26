import { describe, expect, it } from "vitest";
import { Type } from "typebox";
import {
  fauxAssistantMessage,
  fauxToolCall,
  type FauxResponseStep,
  type UserMessage
} from "@earendil-works/pi-ai";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  AgentUserInputRequestedPayloadSchema,
  WRITE_APPROVAL_MAX_TOOL_CALLS,
  WRITE_APPROVAL_QUESTION_ID
} from "@deepwrite/contracts";
import { AgentUserInputBroker } from "../user-input-broker";
import type { AgentRuntimeEvent } from "../runtime-types";
import { WRITE_APPROVAL_RESULTS_HEADING } from "../write-approval";
import { ConversationAgentCache } from "./run-agent";
import { AgentRunKernel } from "./run-kernel";
import { createWriteApprovalGate } from "./write-approval-gate";

const runtime = {
  mode: "local-faux" as const,
  provider: "example",
  model: "fixture"
};

const writeTool: AgentTool = {
  name: "write",
  label: "Write",
  description: "Forms a fixture proposal.",
  parameters: Type.Object({}),
  async execute() {
    return {
      content: [{ type: "text", text: "已形成修改，等待用户审阅。" }],
      details: {
        kind: "workspace-editor-mutation",
        workspaceId: "book",
        stageId: "character_design",
        text: "林岚，二十七岁。",
        baseRevision: "revision",
        summary: "补充人物年龄"
      }
    };
  }
};

const readTool: AgentTool = {
  name: "read",
  label: "Read",
  description: "Reads without writing.",
  parameters: Type.Object({}),
  async execute() {
    return { content: [{ type: "text", text: "内容" }], details: {} };
  }
};

function userTexts(context: { messages: readonly unknown[] }): string[] {
  return context.messages.flatMap((message) => {
    const user = message as UserMessage;
    return user.role === "user" && typeof user.content === "string"
      ? [user.content]
      : [];
  });
}

async function run(options: {
  pauses: boolean;
  tool: AgentTool;
  responses: FauxResponseStep[];
  answer?: (
    event: Extract<AgentRuntimeEvent, { type: "agent.user_input_requested" }>,
    broker: AgentUserInputBroker
  ) => void;
}): Promise<AgentRuntimeEvent[]> {
  const broker = new AgentUserInputBroker();
  const kernel = new AgentRunKernel({
    agents: new ConversationAgentCache(new Map(), {}),
    userInputBroker: broker,
    idleTimeoutMs: 0,
    tokensPerSecond: 0,
    evaluationMode: false,
    retryPolicy: { delaysMs: [] },
    describe: () => runtime
  });
  const events: AgentRuntimeEvent[] = [];
  for await (const event of kernel.run({
    target: {
      runId: "run",
      sessionId: "session",
      signal: new AbortController().signal
    },
    eventSource: { runId: "run", sessionId: "session" },
    portableToolSchemaProfile: "default",
    pausesForWriteApproval: options.pauses,
    build: () => ({ systemPrompt: "Run the fixture.", tools: [options.tool] }),
    userMessageContent: () => "补充林岚的年龄。",
    fauxResponses: () => options.responses
  })) {
    events.push(event);
    if (event.type === "agent.user_input_requested")
      options.answer?.(event, broker);
  }
  return events;
}

describe("write approval gate", () => {
  it("holds the next model request until the user settled the step", async () => {
    const order: string[] = [];
    const seen: string[][] = [];
    const events = await run({
      pauses: true,
      tool: writeTool,
      responses: [
        fauxAssistantMessage(fauxToolCall("write", {}), {
          stopReason: "toolUse"
        }),
        (context) => {
          order.push("model");
          seen.push(userTexts(context));
          return fauxAssistantMessage("已按你的版本继续。");
        }
      ],
      answer: (event, broker) => {
        order.push("answered");
        queueMicrotask(() =>
          broker.resolve({
            sessionId: "session",
            runId: "run",
            requestId: event.payload.requestId,
            answers: [{ id: WRITE_APPROVAL_QUESTION_ID, text: "settled" }],
            writeApproval: {
              items: [
                {
                  title: "人物设计",
                  status: "saved",
                  edited: true,
                  editedText: "林岚，二十八岁。"
                }
              ]
            }
          })
        );
      }
    });

    const request = events.find(
      (event) => event.type === "agent.user_input_requested"
    );
    expect(request?.payload).toMatchObject({
      source: "write_approval",
      writeApproval: { toolCallIds: [expect.any(String)] }
    });
    const proposalIndex = events.findIndex(
      (event) => event.type === "workspace.editor_mutation"
    );
    expect(proposalIndex).toBeGreaterThan(-1);
    expect(events.indexOf(request!)).toBeGreaterThan(proposalIndex);
    expect(request?.payload).toMatchObject({
      writeApproval: {
        toolCallIds: [
          (events[proposalIndex] as { payload: { toolCallId: string } }).payload
            .toolCallId
        ]
      }
    });
    expect(order).toEqual(["answered", "model"]);
    const outcome = seen[0]!.find((text) =>
      text.startsWith(WRITE_APPROVAL_RESULTS_HEADING)
    );
    expect(outcome).toContain("用户修改后保存");
    expect(outcome).toContain("林岚，二十八岁。");
    expect(events.at(-1)?.type).toBe("agent.completed");
  });

  it("does not pause in auto-save mode or after steps without proposals", async () => {
    for (const options of [
      { pauses: false, tool: writeTool },
      { pauses: true, tool: readTool }
    ]) {
      const events = await run({
        ...options,
        responses: [
          fauxAssistantMessage(fauxToolCall(options.tool.name, {}), {
            stopReason: "toolUse"
          }),
          fauxAssistantMessage("完成。")
        ]
      });
      expect(
        events.some((event) => event.type === "agent.user_input_requested")
      ).toBe(false);
      expect(events.at(-1)?.type).toBe("agent.completed");
    }
  });

  it("does not pause the parent write-approval gate for child_tool_details updates", async () => {
    const childUpdateTool: AgentTool = {
      name: "spawn_subagent",
      label: "Spawn",
      description: "Forwards child write proposal via update.",
      parameters: Type.Object({}),
      async execute(_id, _params, _signal, onUpdate) {
        onUpdate?.({
          content: [{ type: "text", text: "子智能体写入提案已同步。" }],
          details: {
            kind: "subagent-progress",
            progress: {
              type: "child_tool_details",
              parentToolCallId: "spawn_parent",
              subagentRunId: "subrun_1",
              subagentId: "writer",
              name: "writer",
              toolCallId: "subrun_1:tool:1",
              toolName: "write",
              result: {
                content: [{ type: "text", text: "已形成修改，等待用户审阅。" }],
                details: {
                  kind: "workspace-editor-mutation",
                  workspaceId: "book",
                  stageId: "character_design",
                  text: "林岚，二十七岁。",
                  baseRevision: "revision",
                  summary: "补充人物年龄"
                }
              },
              isError: false
            }
          }
        });
        return {
          content: [{ type: "text", text: "子任务完成。" }],
          details: { kind: "subagent-result" }
        };
      }
    };
    const events = await run({
      pauses: true,
      tool: childUpdateTool,
      responses: [
        fauxAssistantMessage(fauxToolCall("spawn_subagent", {}), {
          stopReason: "toolUse"
        }),
        fauxAssistantMessage("已汇总。")
      ]
    });

    expect(
      events.some((event) => event.type === "workspace.editor_mutation")
    ).toBe(true);
    expect(
      events.some((event) => event.type === "agent.user_input_requested")
    ).toBe(false);
    expect(events.at(-1)?.type).toBe("agent.completed");
  });

  it("asks for every proposal of a step larger than one request", async () => {
    const asked: string[][] = [];
    const gate = createWriteApprovalGate({
      runtime,
      requestUserInput: async (request) => {
        AgentUserInputRequestedPayloadSchema.parse({
          ...request,
          sessionId: "session",
          runId: "run",
          requestId: `request-${asked.length}`,
          runtime
        });
        asked.push(request.writeApproval!.toolCallIds);
        return {
          sessionId: "session",
          runId: "run",
          requestId: `request-${asked.length}`,
          answers: [{ id: WRITE_APPROVAL_QUESTION_ID, text: "settled" }],
          writeApproval: {
            items: [{ title: `第 ${asked.length} 批`, status: "saved" }]
          }
        };
      }
    });
    const ids = Array.from(
      { length: WRITE_APPROVAL_MAX_TOOL_CALLS + 2 },
      (_, index) => `call_${index}`
    );
    for (const toolCallId of ids) {
      gate.observe({
        type: "long.mutation_proposal",
        payload: { toolCallId }
      } as AgentRuntimeEvent);
    }

    const outcome = await gate.wait();

    expect(asked.flat()).toEqual(ids);
    expect(outcome?.content).toContain("第 1 批");
    expect(outcome?.content).toContain("第 2 批");
    expect(await gate.wait()).toBeUndefined();
  });

  it("pauses for mandatory manual-confirmation proposals even when mandatoryOnly is enabled", async () => {
    const asked: string[][] = [];
    const gate = createWriteApprovalGate({
      runtime,
      mandatoryOnly: true,
      requestUserInput: async (request) => {
        asked.push(request.writeApproval!.toolCallIds);
        return {
          sessionId: "session",
          runId: "run",
          requestId: "request-mandatory",
          answers: [{ id: WRITE_APPROVAL_QUESTION_ID, text: "settled" }],
          writeApproval: {
            items: [{ title: "删除最新连续性账本记录", status: "saved" }]
          }
        };
      }
    });

    gate.observe({
      type: "long.mutation_proposal",
      payload: { toolCallId: "call_normal_mutation" }
    } as AgentRuntimeEvent);
    gate.observe({
      type: "long.ledger_commit_proposal",
      payload: { toolCallId: "call_normal_commit" }
    } as AgentRuntimeEvent);
    expect(await gate.wait()).toBeUndefined();
    expect(asked).toEqual([]);

    gate.observe({
      type: "long.ledger_commit_delete_proposal",
      payload: { toolCallId: "call_delete_ledger" }
    } as AgentRuntimeEvent);
    const outcome = await gate.wait();
    expect(asked).toEqual([["call_delete_ledger"]]);
    expect(outcome?.content).toContain("删除最新连续性账本记录");
  });
});
