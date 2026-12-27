import type { AgentConversationContext } from "./context";
import type { SystemEventEnvelope } from "@deepwrite/contracts";
import { createScopedTranslator } from "../../i18n";
import type { ChatMessage } from "../../types/conversation";
import type {
  PendingToolCallStream,
  ToolCallStreamEventEnvelope
} from "./types";

const t = createScopedTranslator("workspace.subagentEvents");

/**
 * Closes children the delegation tool left open, e.g. after lost events or a
 * rejected task list. A single legacy child keeps the tool result as summary.
 */
function settleDelegatedRuns(
  message: ChatMessage,
  toolCallId: string,
  isError: boolean,
  resultSummary: string,
  completedAt: string
): void {
  for (const run of message.subagentRuns ?? []) {
    if (run.parentToolCallId !== toolCallId) continue;
    if (!run.batchTask) {
      if (run.status !== "running") continue;
      run.status = isError ? "error" : "completed";
      run.completedAt = completedAt;
      run.summary = resultSummary;
      if (isError) run.errorMessage = resultSummary;
      continue;
    }
    if (run.status !== "running" && run.status !== "queued") continue;
    run.status = isError
      ? "error"
      : run.status === "queued"
        ? "skipped"
        : "error";
    run.completedAt = completedAt;
    run.errorMessage = isError
      ? resultSummary
      : t("theSubtaskEndedWithoutAFinalStatus");
  }
}

type ToolStreamApplyContext = Pick<
  AgentConversationContext,
  "ensureActivityMessage" | "messageMutations"
>;

type ToolEventsContext = Pick<
  AgentConversationContext,
  | "acceptsRetryActivity"
  | "ensureActivityMessage"
  | "messageMutations"
  | "ensurePendingSubagentRunForTool"
  | "pendingAgentTextDelta"
  | "pendingToolCallStreams"
  | "flushPendingAgentTextDelta"
  | "scheduleStreamPresentation"
>;

export function applyToolCallStream(
  ctx: ToolStreamApplyContext,
  pending: PendingToolCallStream
): void {
  const argumentsDelta = pending.chunks.join("");
  const message = ctx.ensureActivityMessage(
    pending.runId,
    pending.runtime,
    pending.createdAt
  );
  message.processingStartedAt ??= pending.createdAt;
  let toolCall = pending.toolCallId
    ? message.toolCalls?.find(
        (candidate) => candidate.id === pending.toolCallId
      )
    : undefined;
  if (!toolCall) {
    const streamCandidate = message.toolCalls?.find(
      (candidate) => candidate.streamId === pending.streamId
    );
    const hasCompatibleIdentity =
      !pending.toolCallId ||
      streamCandidate?.id === pending.toolCallId ||
      streamCandidate?.id === pending.streamId;
    if (streamCandidate && hasCompatibleIdentity) {
      toolCall = streamCandidate;
    }
  }
  if (!toolCall) {
    toolCall = {
      id: pending.toolCallId ?? pending.streamId,
      streamId: pending.streamId,
      name: pending.toolName ?? "tool_call",
      args: pending.args,
      argumentsText: argumentsDelta,
      argumentsComplete: pending.phase === "end",
      status: "preparing",
      requestedAt: pending.createdAt
    };
    (message.toolCalls ??= []).push(toolCall);
    (message.processingSteps ??= []).push({
      id: pending.eventId,
      type: "tool",
      toolCallId: toolCall.id,
      createdAt: pending.createdAt
    });
  } else {
    const previousId = toolCall.id;
    toolCall.streamId = pending.streamId;
    toolCall.name = pending.toolName ?? toolCall.name;
    if (argumentsDelta) {
      ctx.messageMutations.appendText(
        toolCall,
        "argumentsText",
        argumentsDelta
      );
    }
    toolCall.argumentsComplete = pending.phase === "end";
    if (pending.args !== undefined) {
      toolCall.args = pending.args;
    }
    if (pending.toolCallId && previousId !== pending.toolCallId) {
      toolCall.id = pending.toolCallId;
      for (const step of message.processingSteps ?? []) {
        if (step.type === "tool" && step.toolCallId === previousId) {
          step.toolCallId = pending.toolCallId;
        }
      }
    }
  }
  if (!message.tools?.some((tool) => tool.id === toolCall.id)) {
    message.tools = [
      ...(message.tools ?? []),
      {
        id: toolCall.id,
        name: toolCall.name,
        status: "running"
      }
    ];
  }
}

export function queueToolCallStream(
  ctx: ToolEventsContext,
  event: ToolCallStreamEventEnvelope
): void {
  const { payload } = event;
  if (!ctx.acceptsRetryActivity(payload.runId, event.timestamp)) return;
  if (ctx.pendingAgentTextDelta) {
    // Preserve arrival order when switching from text/thinking to a tool step.
    ctx.flushPendingAgentTextDelta();
  }
  const existing =
    payload.phase === "start"
      ? undefined
      : ctx.pendingToolCallStreams.find((candidate) => {
          if (candidate.runId !== payload.runId || candidate.phase === "end") {
            return false;
          }
          if (payload.toolCallId && candidate.toolCallId) {
            return candidate.toolCallId === payload.toolCallId;
          }
          return candidate.streamId === payload.streamId;
        });
  if (existing) {
    existing.chunks.push(payload.argumentsDelta);
    existing.streamId = payload.streamId;
    existing.runtime = payload.runtime;
    if (payload.toolCallId) existing.toolCallId = payload.toolCallId;
    if (payload.toolName) existing.toolName = payload.toolName;
    if (payload.args !== undefined) existing.args = payload.args;
    if (payload.phase === "end") existing.phase = "end";
  } else {
    ctx.pendingToolCallStreams.push({
      runId: payload.runId,
      streamId: payload.streamId,
      phase: payload.phase,
      runtime: payload.runtime,
      eventId: event.id,
      createdAt: event.timestamp,
      chunks: [payload.argumentsDelta],
      ...(payload.toolCallId ? { toolCallId: payload.toolCallId } : {}),
      ...(payload.toolName ? { toolName: payload.toolName } : {}),
      ...(payload.args !== undefined ? { args: payload.args } : {})
    });
  }
  ctx.scheduleStreamPresentation();
}

export function handleToolEvent(
  ctx: ToolEventsContext,
  event: Extract<
    SystemEventEnvelope,
    {
      type:
        "tool.call_stream" | "tool.call_requested" | "tool.execution_completed";
    }
  >
): void {
  const runId = event.payload.runId;
  if (event.type === "tool.call_stream") {
    queueToolCallStream(ctx, event);
    return;
  }
  if (event.type === "tool.call_requested") {
    if (!ctx.acceptsRetryActivity(runId, event.timestamp)) return;
    const message = ctx.ensureActivityMessage(
      runId,
      event.payload.runtime,
      event.timestamp
    );
    if (event.payload.toolName === "spawn_subagent") {
      ctx.ensurePendingSubagentRunForTool(
        message,
        event.payload.toolCallId,
        event.payload.args,
        event.payload.runtime,
        event.timestamp
      );
    }
    if (!message.tools?.some((tool) => tool.id === event.payload.toolCallId)) {
      message.tools = [
        ...(message.tools ?? []),
        {
          id: event.payload.toolCallId,
          name: event.payload.toolName,
          status: "running"
        }
      ];
    }
    message.processingStartedAt ??= event.timestamp;
    const existing =
      message.toolCalls?.find(
        (toolCall) => toolCall.id === event.payload.toolCallId
      ) ??
      [...(message.toolCalls ?? [])]
        .reverse()
        .find(
          (toolCall) =>
            toolCall.status === "preparing" &&
            toolCall.name === event.payload.toolName
        );
    if (existing) {
      const previousId = existing.id;
      existing.id = event.payload.toolCallId;
      existing.name = event.payload.toolName;
      existing.args = event.payload.args;
      existing.status = "running";
      existing.argumentsComplete = true;
      if (event.payload.providerCall) {
        (existing.providerCalls ??= []).push(event.payload.providerCall);
      }
      for (const step of message.processingSteps ?? []) {
        if (step.type === "tool" && step.toolCallId === previousId) {
          step.toolCallId = event.payload.toolCallId;
        }
      }
    } else {
      (message.toolCalls ??= []).push({
        id: event.payload.toolCallId,
        name: event.payload.toolName,
        args: event.payload.args,
        ...(event.payload.providerCall
          ? { providerCalls: [event.payload.providerCall] }
          : {}),
        status: "running",
        requestedAt: event.timestamp
      });
    }
    if (
      !message.processingSteps?.some(
        (step) =>
          step.type === "tool" && step.toolCallId === event.payload.toolCallId
      )
    ) {
      (message.processingSteps ??= []).push({
        id: event.id,
        type: "tool",
        toolCallId: event.payload.toolCallId,
        createdAt: event.timestamp
      });
    }
    return;
  }
  if (event.type === "tool.execution_completed") {
    if (!ctx.acceptsRetryActivity(runId, event.timestamp)) return;
    const message = ctx.ensureActivityMessage(
      runId,
      event.payload.runtime,
      event.timestamp
    );
    if (event.payload.toolName === "spawn_subagent") {
      settleDelegatedRuns(
        message,
        event.payload.toolCallId,
        event.payload.isError,
        event.payload.resultSummary,
        event.timestamp
      );
    }
    const tools = message.tools ?? [];
    const existingTool = tools.find(
      (tool) => tool.id === event.payload.toolCallId
    );
    if (existingTool) {
      existingTool.status = event.payload.isError ? "error" : "completed";
      existingTool.summary = event.payload.resultSummary;
    } else {
      message.tools = [
        ...tools,
        {
          id: event.payload.toolCallId,
          name: event.payload.toolName,
          status: event.payload.isError ? "error" : "completed",
          summary: event.payload.resultSummary
        }
      ];
    }
    message.processingStartedAt ??= event.timestamp;
    let toolCall = message.toolCalls?.find(
      (item) => item.id === event.payload.toolCallId
    );
    if (!toolCall) {
      toolCall = {
        id: event.payload.toolCallId,
        name: event.payload.toolName,
        args: undefined,
        status: event.payload.isError ? "error" : "completed",
        requestedAt: event.timestamp
      };
      (message.toolCalls ??= []).push(toolCall);
    }
    if (
      !message.processingSteps?.some(
        (step) =>
          step.type === "tool" && step.toolCallId === event.payload.toolCallId
      )
    ) {
      (message.processingSteps ??= []).push({
        id: event.id,
        type: "tool",
        toolCallId: event.payload.toolCallId,
        createdAt: event.timestamp
      });
    }
    toolCall.name = event.payload.toolName;
    toolCall.status = event.payload.isError ? "error" : "completed";
    toolCall.completedAt = event.timestamp;
    toolCall.resultSummary = event.payload.resultSummary;
    toolCall.isError = event.payload.isError;
    // Live events already passed AgentToolCompletedPayloadSchema. Only stored
    // cards need the Zod parser, which stays out of the startup bundle.
    const { toolCallId, details } = event.payload;
    if (
      (event.payload.toolName === "graph_propose_network" ||
        event.payload.toolName === "graph_propose_map" ||
        event.payload.toolName === "graph_propose_patch") &&
      !event.payload.isError &&
      details &&
      !message.graphApprovals?.some((a) => a.toolCallId === toolCallId)
    ) {
      message.graphApprovals = [
        ...(message.graphApprovals ?? []),
        {
          toolCallId,
          details,
          state:
            details.kind === "work-graph-patch-applied" ? "saved" : "waiting",
          ...(details.graphId ? { graphId: details.graphId } : {})
        }
      ];
    }
    return;
  }
}
