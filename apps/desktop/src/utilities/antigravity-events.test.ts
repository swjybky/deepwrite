import { describe, expect, it } from "vitest";
import { SystemEventEnvelopeSchema } from "@deepwrite/contracts";
import type { AgentRuntimeEvent } from "@deepwrite/pi-runtime-adapter";
import { createAntigravityEvents } from "./antigravity-events";
import { toEventEnvelope } from "./agent-event-envelope";

const runtime = {
  provider: "antigravity",
  model: "synthetic-model",
  mode: "provider" as const
};
function events() {
  const output: AgentRuntimeEvent[] = [];
  return {
    output,
    map: createAntigravityEvents(
      { runId: "run_a", sessionId: "session_a" },
      runtime,
      (event) => output.push(event)
    )
  };
}

describe("Antigravity ACP updates", () => {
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
});
