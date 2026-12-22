import { describe, expect, it } from "vitest";
import { SystemEventEnvelopeSchema } from "@deepwrite/contracts";
import type { AgentRuntimeEvent } from "@deepwrite/pi-runtime-adapter";
import {
  createAntigravityEvents,
  parseAntigravitySubagentRoster
} from "./antigravity-events";
import { toEventEnvelope } from "./agent-event-envelope";

const runtime = {
  provider: "antigravity",
  model: "synthetic-model",
  mode: "provider" as const
};
function events(
  subagents?: {
    id: string;
    name: string;
    nativeName: string;
    modelTier?: "flash_lite" | "flash" | "pro";
  }[]
) {
  const output: AgentRuntimeEvent[] = [];
  return {
    output,
    map: createAntigravityEvents(
      { runId: "run_a", sessionId: "session_a" },
      runtime,
      (event) => output.push(event),
      subagents ? { subagents } : undefined
    )
  };
}

describe("Antigravity ACP updates", () => {
  it("shows the DeepWrite tool behind the MCP dispatcher", () => {
    const { map, output } = events();
    map.start();
    map.update({
      sessionUpdate: "tool_call",
      toolCallId: "child:call_2",
      name: "call_mcp_tool",
      args: {
        ServerName: "deepwrite_work",
        ToolName: "read",
        Arguments: { documentId: "plot" }
      }
    });
    expect(
      output.find((event) => event.type === "agent.tool_requested")?.payload
    ).toMatchObject({
      toolCallId: "child:call_2",
      toolName: "read",
      args: { documentId: "plot" }
    });
  });

  it("shows the DeepWrite result when the native completion has no text", () => {
    const { map, output } = events();
    map.start();
    const tool = {
      toolCallId: "call_read",
      name: "mcp_deepwrite_read",
      kind: "other",
      rawInput: { id: "chapter_one" }
    };
    map.update({ sessionUpdate: "tool_call", ...tool });
    map.toolResult("call_read", "第一章正文");
    map.update({
      sessionUpdate: "tool_call_update",
      ...tool,
      status: "completed"
    });
    expect(
      output.find(({ type }) => type === "agent.tool_completed")?.payload
    ).toMatchObject({ toolName: "read", resultSummary: "第一章正文" });
  });

  it("keeps graph proposal details so the chat can show the graph card", () => {
    const { map, output } = events();
    map.start();
    const tool = {
      toolCallId: "call_graph",
      name: "mcp_deepwrite_graph_propose_network",
      kind: "other",
      rawInput: { kind: "character_relation" }
    };
    const details = {
      kind: "work-graph-patch-applied",
      graphId: "graph_1"
    } as unknown as Parameters<typeof map.toolResult>[2];
    map.update({ sessionUpdate: "tool_call", ...tool });
    map.toolResult("call_graph", "已应用", details);
    map.update({
      sessionUpdate: "tool_call_update",
      ...tool,
      status: "completed"
    });
    expect(
      output.find(({ type }) => type === "agent.tool_completed")?.payload
    ).toMatchObject({
      toolName: "graph_propose_network",
      resultSummary: "已应用",
      details
    });
  });

  it("publishes a graph proposal before its review ends and ignores the late completion", () => {
    const { map, output } = events();
    map.start();
    const tool = {
      toolCallId: "call_graph",
      name: "mcp_deepwrite_graph_propose_network",
      kind: "other",
      rawInput: { kind: "character_relation" }
    };
    const details = {
      kind: "work-graph-patch-proposal",
      graphKind: "character_relation"
    } as unknown as Parameters<typeof map.toolResult>[2];
    map.update({ sessionUpdate: "tool_call", ...tool });
    map.toolResult("call_graph", "等待审批", details);
    const completed = () =>
      output.filter(({ type }) => type === "agent.tool_completed");
    expect(completed()).toHaveLength(1);
    expect(completed()[0]?.payload).toMatchObject({
      toolCallId: "call_graph",
      toolName: "graph_propose_network",
      isError: false,
      details
    });
    map.update({
      sessionUpdate: "tool_call_update",
      ...tool,
      status: "completed"
    });
    expect(completed()).toHaveLength(1);
  });

  it("keeps unusual native tool updates within the event contract", () => {
    const { map, output } = events();
    map.start();
    const long = "字".repeat(6000);
    for (const [toolCallId, name] of [
      ["long_result", "mcp_deepwrite_read"],
      ["unnamed", ""],
      ["bare_prefix", "mcp_deepwrite_"],
      ["empty_dispatch", "call_mcp_tool"]
    ] as const)
      map.update({
        sessionUpdate: "tool_call",
        toolCallId,
        name,
        kind: "other",
        args: { ServerName: "deepwrite", ToolName: "" }
      });
    map.update({
      sessionUpdate: "tool_call_update",
      toolCallId: "long_result",
      status: "completed",
      content: [{ type: "content", content: { type: "text", text: long } }]
    });
    map.update({
      sessionUpdate: "tool_call_update",
      toolCallId: "unnamed",
      status: "failed"
    });
    map.denied({ toolCallId: "denied", name: "run_command" }, long, true);
    expect(
      output.filter(({ type }) => type === "agent.tool_requested")
    ).toHaveLength(5);
    for (const event of output)
      expect(
        SystemEventEnvelopeSchema.safeParse(
          toEventEnvelope(event, "synthetic-correlation")
        ).error
      ).toBeUndefined();
  });

  it("maps text, thoughts, child tool cards, and actual usage exactly once", () => {
    const { map, output } = events();
    map.start();
    map.update({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Story" }
    });
    map.update({
      sessionUpdate: "agent_thought_chunk",
      content: { type: "text", text: "Plan" }
    });
    map.update({
      sessionUpdate: "tool_call",
      toolCallId: "child:call_1",
      name: "mcp_deepwrite_read",
      args: { id: "draft" }
    });
    const update = {
      sessionUpdate: "tool_call_update",
      toolCallId: "child:call_1",
      status: "completed",
      content: [{ type: "content", content: { type: "text", text: "Draft" } }]
    };
    map.update(update);
    map.update(update);
    map.update({ sessionUpdate: "usage_update", used: 3000, size: 20000 });
    map.finish({
      stopReason: "end_turn",
      usage: {
        inputTokens: 20,
        outputTokens: 5,
        cachedReadTokens: 7,
        totalTokens: 32
      }
    });
    expect(output.map((event) => event.type)).toEqual([
      "agent.turn_started",
      "agent.delta",
      "agent.thinking_delta",
      "agent.tool_requested",
      "agent.tool_completed",
      "agent.usage_observed",
      "agent.completed"
    ]);
    expect(output[4]).toMatchObject({
      payload: {
        toolCallId: "child:call_1",
        toolName: "read",
        resultSummary: "Draft"
      }
    });
    expect(output[5]).toMatchObject({
      payload: { context: { usedTokens: 3000, contextWindow: 20000 } }
    });
    expect(output[6]).toMatchObject({
      payload: {
        content: "Story",
        thinking: "Plan",
        usage: {
          inputTokens: 20,
          outputTokens: 5,
          cacheReadTokens: 7,
          cacheWriteTokens: 0,
          totalTokens: 32
        }
      }
    });
    for (const event of output)
      expect(
        SystemEventEnvelopeSchema.safeParse(
          toEventEnvelope(event, "synthetic-correlation")
        ).success
      ).toBe(true);
  });

  it("preserves a refusal and maps cancel to the existing stopped message", () => {
    const { map, output } = events();
    map.denied(
      { toolCallId: "call_2", name: "run_command" },
      "Tool not permitted",
      true
    );
    map.update({
      sessionUpdate: "tool_call_update",
      toolCallId: "call_2",
      status: "failed"
    });
    map.finish({ stopReason: "cancelled" });
    expect(output).toHaveLength(3);
    expect(output[1]).toMatchObject({
      type: "agent.tool_completed",
      payload: { isError: true, resultSummary: "Denied: Tool not permitted" }
    });
    expect(output[2]).toMatchObject({
      type: "agent.error",
      payload: { code: "pi_agent.aborted" }
    });
  });

  it("maps invoke_subagent, child wire tools, transcript tools, and completion into subagent events", () => {
    const { map, output } = events([
      {
        id: "member-critic",
        name: "剧情审稿员",
        nativeName: "entry-111111111111"
      }
    ]);
    map.start();
    map.update({
      sessionUpdate: "tool_call",
      toolCallId: "call_invoke_1",
      name: "invoke_subagent",
      args: {
        TypeName: "entry-111111111111",
        Role: "Plot Critic",
        Prompt: "检查第一章伏笔"
      },
      status: "in_progress"
    });
    map.update({
      sessionUpdate: "tool_call_update",
      toolCallId: "call_invoke_1",
      name: "invoke_subagent",
      status: "completed"
    });
    // Launching invoke_subagent completes immediately on ACP; the subagent must stay running.
    expect(output.some((event) => event.type === "subagent.completed")).toBe(
      false
    );
    expect(output.find((event) => event.type === "subagent.started")).toEqual({
      type: "subagent.started",
      runId: "run_a",
      sessionId: "session_a",
      payload: {
        parentToolCallId: "call_invoke_1",
        subagentRunId: "ag_sub:call_invoke_1",
        subagentId: "member-critic",
        name: "剧情审稿员",
        task: "检查第一章伏笔",
        runtime: { ...runtime, requestedModel: runtime.model }
      }
    });

    map.bindSubagentConversation("call_invoke_1", "conv-child-1");
    // Child permission-gated MCP call comes over ACP wire with <childId>:<callId>.
    map.update({
      sessionUpdate: "tool_call",
      toolCallId: "conv-child-1:call_mcp_1",
      name: "call_mcp_tool",
      kind: "other",
      args: {
        ServerName: "deepwrite_work",
        ToolName: "read",
        Arguments: { id: "chapter_one" }
      },
      status: "in_progress"
    });
    map.toolResult("conv-child-1:call_mcp_1", "第一章内容");
    map.update({
      sessionUpdate: "tool_call_update",
      toolCallId: "conv-child-1:call_mcp_1",
      name: "call_mcp_tool",
      status: "completed"
    });
    // Wire-observed call_mcp_tool should be deduplicated when transcript reports it.
    expect(
      map.subagentToolStarted(
        "conv-child-1",
        "conv-child-1:step_1_0",
        "call_mcp_tool",
        { ServerName: "deepwrite_work", ToolName: "read", Arguments: {} }
      )
    ).toBe(false);
    // Auto-approved read_file only exists in transcript and must be emitted.
    expect(
      map.subagentToolStarted(
        "conv-child-1",
        "conv-child-1:step_2_0",
        "read_file",
        { Path: "materials/notes.md" }
      )
    ).toBe(true);
    map.subagentToolCompleted(
      "conv-child-1",
      "conv-child-1:step_2_0",
      "1: Beacon Seven",
      false
    );
    map.subagentThinking("conv-child-1", "先核对伏笔时间线");
    map.subagentUsage("conv-child-1", {
      inputTokens: 100,
      outputTokens: 40,
      cacheReadTokens: 20,
      cacheWriteTokens: 0
    });
    map.subagentCompleted("conv-child-1", {
      status: "completed",
      summary: "已核对第一章伏笔，时间线一致。"
    });
    map.finish({ stopReason: "end_turn" });

    // Child tools must be routed to subagent.activity, never leaked as main tools.
    expect(
      output.filter(
        (event) =>
          event.type === "agent.tool_requested" &&
          event.payload.toolCallId.startsWith("conv-child-1:")
      )
    ).toHaveLength(0);

    const activities = output
      .filter((event) => event.type === "subagent.activity")
      .map((event) => event.payload.activity);
    expect(activities).toEqual([
      {
        type: "tool_requested",
        toolCallId: "conv-child-1:call_mcp_1",
        toolName: "read",
        args: { id: "chapter_one" }
      },
      {
        type: "tool_completed",
        toolCallId: "conv-child-1:call_mcp_1",
        toolName: "read",
        resultSummary: "第一章内容",
        isError: false
      },
      {
        type: "tool_requested",
        toolCallId: "conv-child-1:step_2_0",
        toolName: "read_file",
        args: { Path: "materials/notes.md" }
      },
      {
        type: "tool_completed",
        toolCallId: "conv-child-1:step_2_0",
        toolName: "read_file",
        resultSummary: "1: Beacon Seven",
        isError: false
      },
      { type: "thinking_delta", delta: "先核对伏笔时间线" },
      { type: "message_delta", delta: "已核对第一章伏笔，时间线一致。" }
    ]);

    expect(
      output.find((event) => event.type === "subagent.completed")?.payload
    ).toMatchObject({
      parentToolCallId: "call_invoke_1",
      subagentRunId: "ag_sub:call_invoke_1",
      subagentId: "member-critic",
      name: "剧情审稿员",
      status: "completed",
      summary: "已核对第一章伏笔，时间线一致。",
      usage: {
        inputTokens: 100,
        outputTokens: 40,
        cacheReadTokens: 20,
        cacheWriteTokens: 0,
        totalTokens: 160
      }
    });

    for (const event of output) {
      expect(
        SystemEventEnvelopeSchema.safeParse(
          toEventEnvelope(event, "synthetic-correlation")
        ).error
      ).toBeUndefined();
    }
  });

  it("handles denied child tools, follow-up send_message, and settles unfinished subagents on cancel or finish", () => {
    const { map, output } = events([
      { id: "writer-1", name: "文笔润色师", nativeName: "writer-aaaaaaaaaaaa" }
    ]);
    map.start();
    map.update({
      sessionUpdate: "tool_call",
      toolCallId: "call_inv_a",
      name: "invoke_subagent",
      args: {
        TypeName: "writer-aaaaaaaaaaaa",
        Prompt: "润色第一段"
      },
      status: "in_progress"
    });
    // Sole unbound running subagent is auto-bound when a denied child tool arrives early.
    map.denied(
      { toolCallId: "conv-w1:call_cmd", name: "run_command" },
      "Tool not permitted",
      false
    );
    map.subagentCompleted("conv-w1", {
      status: "completed",
      summary: "第一段润色完成"
    });
    // Follow-up send_message to the known child spawns a fresh subagent card.
    map.update({
      sessionUpdate: "tool_call",
      toolCallId: "call_followup",
      name: "send_message",
      args: {
        Recipient: "conv-w1",
        Message: "再压缩一半字数"
      },
      status: "in_progress"
    });
    map.update({
      sessionUpdate: "tool_call_update",
      toolCallId: "call_followup",
      name: "send_message",
      status: "completed"
    });
    // Cancelling the parent aborts the still-running follow-up subagent BEFORE agent.error.
    map.finish({ stopReason: "cancelled" });

    const types = output.map((event) => event.type);
    const completedEvents = output.filter(
      (event) => event.type === "subagent.completed"
    );
    expect(completedEvents).toHaveLength(2);
    expect(completedEvents[0]?.payload).toMatchObject({
      parentToolCallId: "call_inv_a",
      status: "completed",
      summary: "第一段润色完成"
    });
    expect(completedEvents[1]?.payload).toMatchObject({
      parentToolCallId: "call_followup",
      subagentId: "writer-1",
      name: "文笔润色师",
      status: "aborted"
    });
    expect(types.lastIndexOf("subagent.completed")).toBeLessThan(
      types.lastIndexOf("agent.error")
    );
    expect(
      output.some(
        (event) =>
          event.type === "subagent.activity" &&
          event.payload.activity.type === "tool_completed" &&
          event.payload.activity.isError &&
          event.payload.activity.resultSummary === "已拒绝: Tool not permitted"
      )
    ).toBe(true);
    for (const event of output) {
      expect(
        SystemEventEnvelopeSchema.safeParse(
          toEventEnvelope(event, "synthetic-correlation")
        ).error
      ).toBeUndefined();
    }
  });

  it("parses subagent display names from AGENTS.md roster", () => {
    const roster = parseAntigravitySubagentRoster(
      [
        "Main instructions",
        "",
        "Available subagents (use the names after the colon as TypeName):",
        '- "大纲师": entry-111111111111',
        '- "Plot Critic": plot-critic-222222222222',
        ""
      ].join("\n")
    );
    expect(roster).toEqual([
      {
        id: "entry-111111111111",
        name: "大纲师",
        nativeName: "entry-111111111111"
      },
      {
        id: "plot-critic-222222222222",
        name: "Plot Critic",
        nativeName: "plot-critic-222222222222"
      }
    ]);
  });

  it("attributes requested subagent tier and ground-truth observed execution model instead of copying parent runtime", () => {
    const { map, output } = events([
      {
        id: "member-fast",
        name: "速写员",
        nativeName: "fast-111111111111",
        modelTier: "flash"
      }
    ]);
    map.start();
    map.update({
      sessionUpdate: "tool_call",
      toolCallId: "call_fast_1",
      name: "invoke_subagent",
      args: {
        TypeName: "fast-111111111111",
        Role: "速写员",
        Prompt: "快速起草场景"
      },
      status: "in_progress"
    });
    map.bindSubagentConversation("call_fast_1", "conv-fast-1", {
      typeName: "fast-111111111111"
    });
    map.subagentModelObserved("conv-fast-1", "gemini-4-hydrogen-tiered-high");
    map.subagentTaskUpdated(
      "conv-fast-1",
      "快速起草场景\n\n补充指令：突出雨夜氛围"
    );
    map.subagentMessage("conv-fast-1", "草稿完成");
    map.subagentCompleted("conv-fast-1", {
      status: "completed",
      summary: "草稿完成"
    });
    // Late task updates after completion are ignored.
    map.subagentTaskUpdated("conv-fast-1", "不应覆盖已完成任务");

    const startedEvents = output.filter(
      (event) => event.type === "subagent.started"
    );
    const started = startedEvents[0];
    const completed = output.find(
      (event) => event.type === "subagent.completed"
    );
    expect(startedEvents).toHaveLength(2);
    expect(startedEvents[1]?.payload).toMatchObject({
      subagentRunId: "ag_sub:call_fast_1",
      task: "快速起草场景\n\n补充指令：突出雨夜氛围"
    });
    expect(started?.payload).toMatchObject({
      runtime: {
        provider: "antigravity",
        model: "flash",
        requestedModel: "flash"
      }
    });
    expect(completed?.payload).toMatchObject({
      runtime: {
        provider: "antigravity",
        model: "gemini-4-hydrogen-tiered-high",
        requestedModel: "flash",
        observedModel: "gemini-4-hydrogen-tiered-high"
      }
    });
  });

  it("upgrades an initially unidentified subagent identity when late role resolution arrives", () => {
    const { map, output } = events([
      {
        id: "entry-4651dd6af6b2",
        name: "掌世者·正文",
        nativeName: "entry-4651dd6af6b2"
      }
    ]);
    map.start();
    map.bindSubagentConversation("child-1", "child-1", {
      typeName: "unidentified_codex_role",
      role: "未识别岗位",
      prompt: ""
    });
    map.subagentTaskUpdated("child-1", "", {
      typeName: "entry-4651dd6af6b2"
    });
    map.subagentCompleted("child-1", {
      status: "completed",
      summary: "已完成正文"
    });

    const startedEvents = output.filter(
      (event) => event.type === "subagent.started"
    );
    expect(startedEvents).toHaveLength(2);
    expect(startedEvents[0]?.payload).toMatchObject({
      subagentId: "unidentified_codex_role",
      name: "未识别岗位",
      task: "未识别岗位"
    });
    expect(startedEvents[1]?.payload).toMatchObject({
      subagentId: "entry-4651dd6af6b2",
      name: "掌世者·正文",
      task: "掌世者·正文"
    });
    expect(
      output.find((event) => event.type === "subagent.completed")?.payload
    ).toMatchObject({
      subagentId: "entry-4651dd6af6b2",
      name: "掌世者·正文"
    });
  });
});
