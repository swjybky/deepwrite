import type { AgentRuntimeRef, AgentUsage } from "@deepwrite/contracts";
import type { AgentRuntimeEvent } from "@deepwrite/pi-runtime-adapter";
import { nowIso } from "@deepwrite/shared";
import { DW_MCP_TOOL_PREFIX, record } from "./antigravity-permission";

const MAX_TOOL_TEXT = 8_000;

function usageFrom(value: unknown): AgentUsage | undefined {
  const usage = record(value);
  const tokens = (value: unknown): number =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0
      ? value
      : 0;
  if (
    typeof usage.inputTokens !== "number" &&
    typeof usage.outputTokens !== "number"
  )
    return undefined;
  const inputTokens = tokens(usage.inputTokens);
  const outputTokens = tokens(usage.outputTokens);
  const cacheReadTokens = tokens(usage.cachedReadTokens);
  const cacheWriteTokens = tokens(usage.cachedWriteTokens);
  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens:
      tokens(usage.totalTokens) ||
      inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens
  };
}

export function createAntigravityEvents(
  ids: { runId: string; sessionId: string },
  runtime: AgentRuntimeRef,
  emit: (event: AgentRuntimeEvent) => void
) {
  const messageId = `${ids.runId}_assistant`;
  const turnId = `${ids.runId}:antigravity`;
  const activeTools = new Map<string, string>();
  const completedTools = new Set<string>();
  let content = "";
  let thinking = "";
  let usage: AgentUsage | undefined;
  let hadToolCall = false;

  const toolStarted = (tool: Record<string, unknown>) => {
    if (
      typeof tool.toolCallId !== "string" ||
      !tool.toolCallId ||
      activeTools.has(tool.toolCallId) ||
      completedTools.has(tool.toolCallId)
    )
      return;
    const rawName =
      typeof tool.name === "string"
        ? tool.name
        : typeof tool.title === "string"
          ? tool.title
          : "Antigravity";
    const toolName = rawName.replace(
      new RegExp(`^${DW_MCP_TOOL_PREFIX}`, "u"),
      ""
    );
    activeTools.set(tool.toolCallId, toolName);
    hadToolCall = true;
    emit({
      type: "agent.tool_requested",
      ...ids,
      payload: {
        toolCallId: tool.toolCallId,
        toolName,
        args: tool.rawInput ?? tool.args ?? {},
        runtime
      }
    });
  };

  const toolCompleted = (
    toolCallId: string,
    resultSummary: string,
    isError: boolean
  ) => {
    const toolName = activeTools.get(toolCallId);
    if (!toolName) return;
    activeTools.delete(toolCallId);
    completedTools.add(toolCallId);
    emit({
      type: "agent.tool_completed",
      ...ids,
      payload: {
        toolCallId,
        toolName,
        resultSummary: resultSummary.slice(0, MAX_TOOL_TEXT),
        isError,
        runtime
      }
    });
  };

  return {
    start() {
      emit({
        type: "agent.turn_started",
        ...ids,
        payload: { messageId, turnId, attempt: 1, maxAttempts: 1, runtime }
      });
    },
    update(raw: unknown) {
      const update = record(raw);
      if (
        update.sessionUpdate === "agent_message_chunk" ||
        update.sessionUpdate === "agent_thought_chunk"
      ) {
        const block = record(update.content);
        if (
          block.type !== "text" ||
          typeof block.text !== "string" ||
          !block.text
        )
          return;
        if (update.sessionUpdate === "agent_message_chunk")
          content += block.text;
        else thinking += block.text;
        emit({
          type:
            update.sessionUpdate === "agent_message_chunk"
              ? "agent.delta"
              : "agent.thinking_delta",
          ...ids,
          payload: { messageId, delta: block.text, runtime }
        });
      } else if (
        update.sessionUpdate === "tool_call" ||
        update.sessionUpdate === "tool_call_update"
      ) {
        toolStarted(update);
        if (
          (update.status === "completed" || update.status === "failed") &&
          typeof update.toolCallId === "string"
        ) {
          const blocks = Array.isArray(update.content) ? update.content : [];
          const summary = blocks
            .map((value) => {
              const item = record(value);
              const block = record(item.content);
              return typeof block.text === "string" ? block.text : "";
            })
            .filter(Boolean)
            .join("\n");
          toolCompleted(
            update.toolCallId,
            summary ||
              (update.status === "failed" ? "Tool failed." : "Tool completed."),
            update.status === "failed"
          );
        }
      } else if (update.sessionUpdate === "usage_update") {
        usage = usageFrom(update.usage ?? update) ?? usage;
      }
    },
    denied(tool: Record<string, unknown>, reason: string, english: boolean) {
      toolStarted(tool);
      if (typeof tool.toolCallId === "string")
        toolCompleted(
          tool.toolCallId,
          `${english ? "Denied" : "已拒绝"}: ${reason}`,
          true
        );
    },
    notice(text: string) {
      thinking += `${text}\n`;
      emit({
        type: "agent.thinking_delta",
        ...ids,
        payload: { messageId, delta: `${text}\n`, runtime }
      });
    },
    finish(result: Record<string, unknown>) {
      const stopReason =
        typeof result.stopReason === "string" ? result.stopReason : "unknown";
      usage = usageFrom(result.usage) ?? usage;
      if (usage)
        emit({
          type: "agent.usage_observed",
          ...ids,
          payload: {
            observationId: turnId,
            observedAt: nowIso(),
            messageId,
            turnId,
            attempt: 1,
            status:
              stopReason === "cancelled"
                ? "aborted"
                : [
                      "end_turn",
                      "max_tokens",
                      "max_turn_requests",
                      "stop"
                    ].includes(stopReason)
                  ? "completed"
                  : "error",
            hadToolCall,
            usage,
            runtime
          }
        });
      if (stopReason === "cancelled") {
        emit({
          type: "agent.error",
          ...ids,
          payload: {
            code: "pi_agent.aborted",
            message: "智能体运行已中止。",
            runtime
          }
        });
      } else if (
        ["end_turn", "max_tokens", "max_turn_requests", "stop"].includes(
          stopReason
        )
      ) {
        emit({
          type: "agent.completed",
          ...ids,
          payload: {
            messageId,
            content,
            ...(thinking ? { thinking } : {}),
            stopReason,
            ...(usage ? { usage } : {}),
            runtime
          }
        });
      } else {
        emit({
          type: "agent.error",
          ...ids,
          payload: {
            code: "antigravity.prompt_stopped",
            message: "Antigravity could not finish the turn.",
            runtime
          }
        });
      }
    },
    failed(message: string, code: string) {
      emit({
        type: "agent.error",
        ...ids,
        payload: { code, message, runtime }
      });
    }
  };
}
