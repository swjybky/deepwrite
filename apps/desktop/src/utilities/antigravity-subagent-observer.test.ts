import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SystemEventEnvelopeSchema } from "@deepwrite/contracts";
import type { AgentRuntimeEvent } from "@deepwrite/pi-runtime-adapter";
import { toEventEnvelope } from "./agent-event-envelope";
import { createAntigravityEvents } from "./antigravity-events";
import { createAntigravitySubagentObserver } from "./antigravity-subagent-observer";

const runtime = {
  provider: "antigravity",
  model: "synthetic-model",
  mode: "provider" as const
};

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dw-ag-subagent-obs-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function writeJson(path: string, value: unknown) {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, JSON.stringify(value));
}

async function writeJsonl(path: string, lines: unknown[]) {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(
    path,
    `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`
  );
}

describe("Antigravity brain subagent observer", () => {
  it("binds parallel identical subagents by invoke_subagent toolCallId, streams steps, deduplicates wire tools, and completes on parent message", async () => {
    const parentId = "parent-conv-1";
    const childA = "child-conv-a";
    const childB = "child-conv-b";
    const brain = join(root, "antigravity-acp", "brain");
    const output: AgentRuntimeEvent[] = [];
    const events = createAntigravityEvents(
      { runId: "run_obs_1", sessionId: "session_obs_1" },
      runtime,
      (event) => output.push(event),
      {
        subagents: [
          {
            id: "member-critic",
            name: "设定核对员",
            nativeName: "entry-aaaa11111111"
          }
        ]
      }
    );
    const observer = createAntigravitySubagentObserver({
      home: root,
      parentSessionId: parentId,
      sink: events
    });

    events.start();
    await observer.captureBaseline();

    // Parent invokes the same subagent type twice in parallel.
    events.update({
      sessionUpdate: "tool_call",
      toolCallId: "call_inv_1",
      name: "invoke_subagent",
      args: {
        TypeName: "entry-aaaa11111111",
        Role: "Critic A",
        Prompt: "检查灯塔设定"
      },
      status: "in_progress"
    });
    events.update({
      sessionUpdate: "tool_call",
      toolCallId: "call_inv_2",
      name: "invoke_subagent",
      args: {
        TypeName: "entry-aaaa11111111",
        Role: "Critic B",
        Prompt: "润色开篇句子"
      },
      status: "in_progress"
    });

    // Disk metadata appears for both children with exact sourceMetadata toolCall.id join keys.
    await writeJson(
      join(brain, parentId, ".system_generated", "subagents", `${childA}.json`),
      {
        conversationId: childA,
        subagentDescriptor: {
          typeName: "entry-aaaa11111111",
          role: "Critic A"
        },
        state: "SUBAGENT_STATE_ALIVE"
      }
    );
    await writeJson(
      join(brain, parentId, ".system_generated", "subagents", `${childB}.json`),
      {
        conversationId: childB,
        subagentDescriptor: {
          typeName: "entry-aaaa11111111",
          role: "Critic B"
        },
        state: "SUBAGENT_STATE_ALIVE"
      }
    );
    await writeJson(
      join(brain, childA, ".system_generated", "messages", "m1.json"),
      {
        id: "m1",
        sender: parentId,
        recipient: childA,
        timestamp: "2026-12-04T01:00:01Z",
        content: "检查灯塔设定",
        sourceMetadata: {
          tool: {
            toolCall: { id: "call_inv_1", name: "invoke_subagent" }
          }
        }
      }
    );
    await writeJson(
      join(brain, childB, ".system_generated", "messages", "m2.json"),
      {
        id: "m2",
        sender: parentId,
        recipient: childB,
        timestamp: "2026-12-04T01:00:02Z",
        content: "润色开篇句子",
        sourceMetadata: {
          tool: {
            toolCall: { id: "call_inv_2", name: "invoke_subagent" }
          }
        }
      }
    );

    await observer.pollNow();

    // Child A performs a wire-gated edit_file before transcript flushes it.
    events.update({
      sessionUpdate: "tool_call",
      toolCallId: `${childA}:call_edit_1`,
      name: "edit_file",
      args: { Path: "materials/note.md" },
      status: "in_progress"
    });
    events.update({
      sessionUpdate: "tool_call_update",
      toolCallId: `${childA}:call_edit_1`,
      name: "edit_file",
      status: "completed",
      content: [{ type: "content", content: { type: "text", text: "Updated" } }]
    });

    // Child A transcript has read_file + edit_file (duplicate of wire) + send_message.
    await writeJsonl(
      join(brain, childA, ".system_generated", "logs", "transcript.jsonl"),
      [
        {
          step_index: 0,
          type: "SYSTEM_MESSAGE",
          status: "DONE",
          content: "检查灯塔设定"
        },
        {
          step_index: 1,
          type: "PLANNER_RESPONSE",
          status: "DONE",
          input_tokens: 1000,
          cache_read_tokens: 200,
          output_tokens: 120,
          thinking: "先读取设定文件",
          tool_calls: [
            { name: "read_file", args: { Path: '"materials/note.md"' } }
          ]
        },
        {
          step_index: 2,
          type: "GENERIC",
          status: "DONE",
          content:
            "Created At: 2026-12-03T20:00:00-05:00\nCompleted At: 2026-12-03T20:00:01-05:00\n1: Beacon Seven"
        },
        {
          step_index: 3,
          type: "PLANNER_RESPONSE",
          status: "DONE",
          input_tokens: 500,
          output_tokens: 80,
          tool_calls: [
            { name: "edit_file", args: { Path: '"materials/note.md"' } }
          ]
        },
        {
          step_index: 4,
          type: "GENERIC",
          status: "DONE",
          content: "Made 1 replacement."
        },
        {
          step_index: 5,
          type: "PLANNER_RESPONSE",
          status: "DONE",
          input_tokens: 300,
          output_tokens: 50,
          tool_calls: [
            {
              name: "send_message",
              args: {
                Recipient: JSON.stringify(parentId),
                Message: '"灯塔已更新为 Beacon Eight"'
              }
            }
          ]
        },
        {
          step_index: 6,
          type: "GENERIC",
          status: "DONE",
          content: `Message sent to "${parentId}".`
        },
        {
          step_index: 7,
          type: "PLANNER_RESPONSE",
          status: "DONE",
          content: "Sent the summary to the parent agent."
        }
      ]
    );

    // Child B (zero-tool) finishes first and delivers a message to parent.
    await writeJsonl(
      join(brain, childB, ".system_generated", "logs", "transcript.jsonl"),
      [
        {
          step_index: 1,
          type: "PLANNER_RESPONSE",
          status: "DONE",
          input_tokens: 600,
          output_tokens: 90,
          thinking: "构思一句意象鲜明的开篇",
          tool_calls: [
            {
              name: "send_message",
              args: {
                Recipient: JSON.stringify(parentId),
                Message: '"雾色中的七号灯塔仍在闪烁。"'
              }
            }
          ]
        },
        {
          step_index: 2,
          type: "GENERIC",
          status: "DONE",
          content: `Message sent to "${parentId}".`
        },
        {
          step_index: 3,
          type: "PLANNER_RESPONSE",
          status: "DONE",
          content: "Sent the sentence to the parent agent."
        }
      ]
    );
    await writeJson(
      join(brain, parentId, ".system_generated", "messages", "reply-b.json"),
      {
        id: "reply-b",
        sender: childB,
        recipient: parentId,
        timestamp: "2026-12-04T01:00:05Z",
        content: "雾色中的七号灯塔仍在闪烁。"
      }
    );

    await observer.pollNow();

    // Child B completed in real time while Child A is still running!
    const completedMidTurn = output.filter(
      (event) => event.type === "subagent.completed"
    );
    expect(completedMidTurn).toHaveLength(1);
    expect(completedMidTurn[0]?.payload).toMatchObject({
      parentToolCallId: "call_inv_2",
      subagentId: "member-critic",
      name: "设定核对员",
      status: "completed",
      summary: "雾色中的七号灯塔仍在闪烁。",
      usage: {
        inputTokens: 600,
        outputTokens: 90,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 690
      }
    });

    // Now Child A sends its reply to parent and we flush.
    await writeJson(
      join(brain, parentId, ".system_generated", "messages", "reply-a.json"),
      {
        id: "reply-a",
        sender: childA,
        recipient: parentId,
        timestamp: "2026-12-04T01:00:08Z",
        content: "灯塔已更新为 Beacon Eight"
      }
    );
    await observer.stopAndFlush();
    events.finish({ stopReason: "end_turn" });

    // Verify Child A's tools: exactly 1 edit_file (from wire, not duplicated) + 1 read_file (from transcript), no send_message.
    const childAToolRequests = output.filter(
      (event) =>
        event.type === "subagent.activity" &&
        event.payload.parentToolCallId === "call_inv_1" &&
        event.payload.activity.type === "tool_requested"
    );
    expect(
      childAToolRequests.map((event) =>
        event.type === "subagent.activity" &&
        event.payload.activity.type === "tool_requested"
          ? event.payload.activity.toolName
          : ""
      )
    ).toEqual(["edit_file", "read_file"]);

    // Verify Child A's read_file had clean args and stripped timestamp header.
    const readFileComplete = output.find(
      (event) =>
        event.type === "subagent.activity" &&
        event.payload.parentToolCallId === "call_inv_1" &&
        event.payload.activity.type === "tool_completed" &&
        event.payload.activity.toolName === "read_file"
    );
    expect(readFileComplete).toMatchObject({
      payload: {
        activity: {
          resultSummary: "1: Beacon Seven",
          isError: false
        }
      }
    });

    // Verify Child B did not emit the redundant "Sent the sentence to the parent agent." text.
    const childBMessages = output
      .filter(
        (event) =>
          event.type === "subagent.activity" &&
          event.payload.parentToolCallId === "call_inv_2" &&
          event.payload.activity.type === "message_delta"
      )
      .map((event) =>
        event.type === "subagent.activity" &&
        event.payload.activity.type === "message_delta"
          ? event.payload.activity.delta
          : ""
      );
    expect(childBMessages).toEqual(["雾色中的七号灯塔仍在闪烁。"]);

    for (const event of output) {
      expect(
        SystemEventEnvelopeSchema.safeParse(
          toEventEnvelope(event, "synthetic-correlation")
        ).error
      ).toBeUndefined();
    }
  });

  it("completes a child as soon as Antigravity 1.6 reports it idle", async () => {
    const parentId = "parent-idle";
    const childId = "child-idle";
    const system = (id: string) =>
      join(root, "antigravity-acp", "brain", id, ".system_generated");
    const output: AgentRuntimeEvent[] = [];
    const events = createAntigravityEvents(
      { runId: "run_idle", sessionId: "session_idle" },
      runtime,
      (event) => output.push(event)
    );
    const observer = createAntigravitySubagentObserver({
      home: root,
      parentSessionId: parentId,
      sink: events
    });
    events.start();
    await writeJson(join(system(parentId), "subagents", "c.json"), {
      conversationId: childId,
      subagentDescriptor: { typeName: "critic" }
    });
    await writeJson(join(system(childId), "messages", "m1.json"), {
      sender: parentId,
      content: "核对"
    });
    await writeJson(join(system(parentId), "messages", "note.json"), {
      sender: "system",
      content: "Something else happened.",
      sourceMetadata: { conversationId: childId }
    });
    await observer.pollNow();
    expect(output.at(-1)?.type).toBe("subagent.started");
    await writeJson(join(system(parentId), "messages", "idle.json"), {
      sender: "system",
      content: `Subagent ${childId} has gone idle. This was the subagent's most recent response: 第一处矛盾\n第二处矛盾`,
      sourceMetadata: { conversationId: childId }
    });
    await observer.pollNow();
    expect(output.at(-1)).toMatchObject({
      type: "subagent.completed",
      payload: { status: "completed", summary: "第一处矛盾\n第二处矛盾" }
    });
  });

  it("ignores historical Turn 1 subagents on session/resume and observes a Turn 2 follow-up", async () => {
    const parentId = "parent-resumed";
    const childId = "child-existing";
    const brain = join(root, "antigravity-acp", "brain");

    // Pre-existing Turn 1 state on disk before Turn 2 starts.
    await writeJson(
      join(
        brain,
        parentId,
        ".system_generated",
        "subagents",
        `${childId}.json`
      ),
      {
        conversationId: childId,
        subagentDescriptor: {
          typeName: "editor-111111111111",
          role: "Editor"
        },
        state: "SUBAGENT_STATE_ALIVE"
      }
    );
    await writeJson(
      join(brain, childId, ".system_generated", "messages", "t1-in.json"),
      {
        id: "t1-in",
        sender: parentId,
        recipient: childId,
        timestamp: "2026-12-04T00:00:01Z",
        content: "Turn 1 task",
        sourceMetadata: {
          tool: { toolCall: { id: "call_t1", name: "invoke_subagent" } }
        }
      }
    );
    await writeJson(
      join(brain, parentId, ".system_generated", "messages", "t1-out.json"),
      {
        id: "t1-out",
        sender: childId,
        recipient: parentId,
        timestamp: "2026-12-04T00:00:05Z",
        content: "Turn 1 reply"
      }
    );
    await writeJsonl(
      join(brain, childId, ".system_generated", "logs", "transcript.jsonl"),
      [
        {
          step_index: 1,
          type: "PLANNER_RESPONSE",
          status: "DONE",
          thinking: "Turn 1 thinking"
        }
      ]
    );

    const output: AgentRuntimeEvent[] = [];
    const events = createAntigravityEvents(
      { runId: "run_t2", sessionId: "session_resumed" },
      runtime,
      (event) => output.push(event),
      {
        subagents: [
          {
            id: "member-editor",
            name: "剧情编辑",
            nativeName: "editor-111111111111"
          }
        ]
      }
    );
    const observer = createAntigravitySubagentObserver({
      home: root,
      parentSessionId: parentId,
      sink: events
    });

    events.start();
    await observer.captureBaseline();
    await observer.pollNow();

    // Baseline must prevent Turn 1 replay.
    expect(output.some((event) => event.type.startsWith("subagent."))).toBe(
      false
    );

    // Turn 2 sends a follow-up message to the existing child.
    events.update({
      sessionUpdate: "tool_call",
      toolCallId: "call_t2_msg",
      name: "send_message",
      args: { Recipient: childId, Message: "Turn 2 follow-up" },
      status: "in_progress"
    });
    await writeJson(
      join(brain, childId, ".system_generated", "messages", "t2-in.json"),
      {
        id: "t2-in",
        sender: parentId,
        recipient: childId,
        timestamp: "2026-12-04T01:00:01Z",
        content: "Turn 2 follow-up",
        sourceMetadata: {
          tool: { toolCall: { id: "call_t2_msg", name: "send_message" } }
        }
      }
    );
    await writeJsonl(
      join(brain, childId, ".system_generated", "logs", "transcript.jsonl"),
      [
        {
          step_index: 1,
          type: "PLANNER_RESPONSE",
          status: "DONE",
          thinking: "Turn 1 thinking"
        },
        {
          step_index: 2,
          type: "PLANNER_RESPONSE",
          status: "DONE",
          thinking: "Turn 2 thinking"
        }
      ]
    );
    await writeJson(
      join(brain, parentId, ".system_generated", "messages", "t2-out.json"),
      {
        id: "t2-out",
        sender: childId,
        recipient: parentId,
        timestamp: "2026-12-04T01:00:05Z",
        content: "Turn 2 reply"
      }
    );

    await observer.stopAndFlush();
    events.finish({ stopReason: "end_turn" });

    expect(
      output.filter((event) => event.type === "subagent.started")
    ).toHaveLength(1);
    expect(
      output.find((event) => event.type === "subagent.started")?.payload
    ).toMatchObject({
      parentToolCallId: "call_t2_msg",
      subagentId: "member-editor",
      name: "剧情编辑",
      task: "Turn 2 follow-up"
    });
    const thinkings = output
      .filter(
        (event) =>
          event.type === "subagent.activity" &&
          event.payload.activity.type === "thinking_delta"
      )
      .map((event) =>
        event.type === "subagent.activity" &&
        event.payload.activity.type === "thinking_delta"
          ? event.payload.activity.delta
          : ""
      );
    expect(thinkings).toEqual(["Turn 2 thinking"]);
    expect(
      output.find((event) => event.type === "subagent.completed")?.payload
    ).toMatchObject({
      parentToolCallId: "call_t2_msg",
      status: "completed",
      summary: "Turn 2 reply"
    });
  });

  it("does not duplicate batched call_mcp_tool calls when transcript flushes before sequential ACP wire tool_calls", async () => {
    const parentId = "parent-batch";
    const childId = "child-batch";
    const brain = join(root, "antigravity-acp", "brain");
    const output: AgentRuntimeEvent[] = [];
    const events = createAntigravityEvents(
      { runId: "run_batch", sessionId: "session_batch" },
      runtime,
      (event) => output.push(event),
      {
        subagents: [
          {
            id: "member-1",
            name: "设定核对员",
            nativeName: "critic-111111111111"
          }
        ]
      }
    );
    const observer = createAntigravitySubagentObserver({
      home: root,
      parentSessionId: parentId,
      sink: events
    });

    events.start();
    await observer.captureBaseline();
    events.update({
      sessionUpdate: "tool_call",
      toolCallId: "call_inv_batch",
      name: "invoke_subagent",
      args: { TypeName: "critic-111111111111", Prompt: "读取所有文档" },
      status: "in_progress"
    });

    await writeJson(
      join(
        brain,
        parentId,
        ".system_generated",
        "subagents",
        `${childId}.json`
      ),
      {
        conversationId: childId,
        subagentDescriptor: { typeName: "critic-111111111111" },
        state: "SUBAGENT_STATE_ALIVE"
      }
    );
    await writeJson(
      join(brain, childId, ".system_generated", "messages", "m1.json"),
      {
        id: "m1",
        sender: parentId,
        recipient: childId,
        timestamp: "2026-12-04T01:00:01Z",
        content: "读取所有文档",
        sourceMetadata: {
          tool: { toolCall: { id: "call_inv_batch", name: "invoke_subagent" } }
        }
      }
    );
    // PLANNER_RESPONSE with 2 batched call_mcp_tool calls appears in transcript BEFORE ACP wire sends them!
    await writeJsonl(
      join(brain, childId, ".system_generated", "logs", "transcript.jsonl"),
      [
        {
          step_index: 1,
          type: "PLANNER_RESPONSE",
          status: "DONE",
          tool_calls: [
            {
              name: "call_mcp_tool",
              args: {
                ServerName: '"deepwrite_work"',
                ToolName: '"list"',
                Arguments: "{}"
              }
            },
            {
              name: "call_mcp_tool",
              args: {
                ServerName: '"deepwrite_work"',
                ToolName: '"read"',
                Arguments: '{"id":"intro"}'
              }
            }
          ]
        }
      ]
    );
    await observer.pollNow();

    // Now ACP wire sends both calls sequentially and their GENERIC steps land on disk.
    events.update({
      sessionUpdate: "tool_call",
      toolCallId: `${childId}:wire_1`,
      name: "call_mcp_tool",
      kind: "other",
      args: { ServerName: "deepwrite_work", ToolName: "list", Arguments: {} },
      status: "in_progress"
    });
    events.update({
      sessionUpdate: "tool_call_update",
      toolCallId: `${childId}:wire_1`,
      name: "call_mcp_tool",
      status: "completed"
    });
    events.update({
      sessionUpdate: "tool_call",
      toolCallId: `${childId}:wire_2`,
      name: "call_mcp_tool",
      kind: "other",
      args: {
        ServerName: "deepwrite_work",
        ToolName: "read",
        Arguments: { id: "intro" }
      },
      status: "in_progress"
    });
    events.update({
      sessionUpdate: "tool_call_update",
      toolCallId: `${childId}:wire_2`,
      name: "call_mcp_tool",
      status: "completed"
    });

    await writeJsonl(
      join(brain, childId, ".system_generated", "logs", "transcript.jsonl"),
      [
        {
          step_index: 1,
          type: "PLANNER_RESPONSE",
          status: "DONE",
          tool_calls: [
            {
              name: "call_mcp_tool",
              args: {
                ServerName: '"deepwrite_work"',
                ToolName: '"list"',
                Arguments: "{}"
              }
            },
            {
              name: "call_mcp_tool",
              args: {
                ServerName: '"deepwrite_work"',
                ToolName: '"read"',
                Arguments: '{"id":"intro"}'
              }
            }
          ]
        },
        { step_index: 2, type: "GENERIC", status: "DONE", content: "list ok" },
        { step_index: 3, type: "GENERIC", status: "DONE", content: "read ok" }
      ]
    );
    await observer.stopAndFlush();
    events.finish({ stopReason: "end_turn" });

    const requested = output.filter(
      (event) =>
        event.type === "subagent.activity" &&
        event.payload.activity.type === "tool_requested"
    );
    expect(requested).toHaveLength(2);
    expect(
      requested.map((event) =>
        event.type === "subagent.activity" &&
        event.payload.activity.type === "tool_requested"
          ? [event.payload.activity.toolCallId, event.payload.activity.toolName]
          : []
      )
    ).toEqual([
      [`${childId}:wire_1`, "list"],
      [`${childId}:wire_2`, "read"]
    ]);
  });

  it("reads child PLANNER_RESPONSE.model from transcript.jsonl to attribute the actual executed model", async () => {
    const parentId = "parent_model_attr";
    const childId = "child_model_attr";
    const brain = join(root, "antigravity-acp", "brain");

    await writeJson(
      join(
        brain,
        parentId,
        ".system_generated",
        "subagents",
        `${childId}.json`
      ),
      {
        conversationId: childId,
        subagentDescriptor: {
          typeName: "planner-222222222222",
          role: "大纲规划师"
        }
      }
    );
    await writeJson(
      join(brain, childId, ".system_generated", "messages", "001.json"),
      {
        id: "in-1",
        sender: parentId,
        recipient: childId,
        timestamp: "2026-12-07T00:00:01Z",
        content: "规划章节大纲",
        sourceMetadata: {
          tool: { toolCall: { id: "call_plan_1", name: "invoke_subagent" } }
        }
      }
    );
    await writeJsonl(
      join(brain, childId, ".system_generated", "logs", "transcript.jsonl"),
      [
        {
          step_index: 1,
          type: "PLANNER_RESPONSE",
          status: "DONE",
          model: "gemini-4-hydrogen-tiered-xhigh",
          content: "大纲已规划完毕。"
        }
      ]
    );
    await writeJson(
      join(brain, parentId, ".system_generated", "messages", "002.json"),
      {
        id: "out-1",
        sender: childId,
        recipient: parentId,
        timestamp: "2026-12-07T00:00:02Z",
        content: "大纲已规划完毕。"
      }
    );

    const output: AgentRuntimeEvent[] = [];
    const events = createAntigravityEvents(
      { runId: "run_attr", sessionId: "session_attr" },
      runtime,
      (event) => output.push(event),
      {
        subagents: [
          {
            id: "member-planner",
            name: "大纲规划师",
            nativeName: "planner-222222222222",
            modelTier: "pro"
          }
        ]
      }
    );
    const observer = createAntigravitySubagentObserver({
      home: root,
      parentSessionId: parentId,
      sink: events
    });
    events.start();
    await observer.stopAndFlush();
    events.finish({ stopReason: "end_turn" });

    expect(
      output.find((event) => event.type === "subagent.completed")?.payload
    ).toMatchObject({
      subagentId: "member-planner",
      runtime: {
        provider: "antigravity",
        model: "gemini-4-hydrogen-tiered-xhigh",
        requestedModel: "pro",
        observedModel: "gemini-4-hydrogen-tiered-xhigh"
      }
    });
  });
});
