import { createScopedTranslator } from "../../i18n";
import { formatModelProviderError } from "../../i18n/errors";
import { handleToolEvent } from "./tool-events";
import type { AgentConversationContext } from "./context";
import type { SystemEventEnvelope } from "@deepwrite/contracts";
import { parseAgentEvaluationSnapshot } from "./clone";
import { finalizeUnfinishedMessageTools } from "./attempt-state";
import { rememberBounded } from "./shared";
import {
  isAgentEvent,
  isStreamedTextDelta,
  isSubagentEvent
} from "./event-kinds";
import { applyContextCompactionEvent } from "./context-compaction";
import { COMPACTION_IDLE_BACKSTOP_MS } from "./idle-timeout";
import { appendSteeringNote } from "./steering-notes";
import { uiMessage } from "../../ui-feedback";
import { officialAgentT } from "../officialAgentLabels";
import {
  completedIdleCompactionTokens,
  contextTokensFromUsage
} from "../../utils/contextWindowUsage";

const t = createScopedTranslator("workspace.events");

type EventsContext = Pick<
  AgentConversationContext,
  | "sessionId"
  | "handledEventIds"
  | "finishedRunIds"
  | "runsAwaitingTerminalEvent"
  | "assistantMessageForRun"
  | "messages"
  | "activeRunId"
  | "pendingAttemptId"
  | "observedRunByAttempt"
  | "failProtocol"
  | "runtime"
  | "approvalModeByAttempt"
  | "rememberRunApprovalMode"
  | "submitting"
  | "scheduleIdleTimeout"
  | "epoch"
  | "flushPendingAgentTextDelta"
  | "handleSubagentEvent"
  | "handleSubagentPlanned"
  | "handleSubagentDrawUpdated"
  | "userInput"
  | "clearIdleTimer"
  | "ensureAssistantMessage"
  | "handleTurnStarted"
  | "handleRetryScheduled"
  | "acceptsRetryActivity"
  | "queueAgentTextDelta"
  | "finalizeRunningSubagents"
  | "finishRun"
  | "markRunStopped"
  | "conversationError"
  | "officialAgentQueueStatus"
  | "officialAgentErrorAction"
  | "markRunError"
  | "followUps"
> &
  Parameters<typeof handleToolEvent>[0];

export function handleEvent(
  ctx: EventsContext,
  event: SystemEventEnvelope
): void {
  if (!isAgentEvent(event) || event.payload.sessionId !== ctx.sessionId.value) {
    return;
  }
  if (ctx.handledEventIds.has(event.id)) {
    return;
  }
  const runId = event.payload.runId;
  const subagentEvent = isSubagentEvent(event);
  const lateTerminalEvent =
    (event.type === "agent.error" ||
      event.type === "agent.message_completed") &&
    ctx.runsAwaitingTerminalEvent.delete(runId);
  const lateEvent =
    lateTerminalEvent ||
    ((subagentEvent || event.type === "agent.evaluation_snapshot") &&
      ctx.finishedRunIds.has(runId) &&
      ctx.messages.value.some(
        (message) => message.role === "assistant" && message.runId === runId
      ));
  if (ctx.finishedRunIds.has(runId) && !lateEvent) return;
  if (ctx.activeRunId.value && ctx.activeRunId.value !== runId && !lateEvent)
    return;
  if (!ctx.activeRunId.value && !lateEvent) {
    if (ctx.pendingAttemptId.value === null) {
      return;
    }
    const observedRunId = ctx.observedRunByAttempt.get(
      ctx.pendingAttemptId.value
    );
    if (observedRunId && observedRunId !== runId) {
      ctx.failProtocol(
        observedRunId,
        t("multipleRunIdsWereReceivedForTheSameRequest"),
        ctx.runtime.value ?? undefined
      );
      return;
    }
    ctx.observedRunByAttempt.set(ctx.pendingAttemptId.value, runId);
    const pendingMode = ctx.approvalModeByAttempt.get(
      ctx.pendingAttemptId.value
    );
    if (pendingMode) ctx.rememberRunApprovalMode(runId, pendingMode);
    ctx.activeRunId.value = runId;
  }
  rememberBounded(ctx.handledEventIds, event.id);
  if (!lateEvent) {
    ctx.submitting.value = false;
    const queueMinTimeoutMs =
      event.type === "agent.queue_status" && event.payload.status === "queued"
        ? ((event.payload.queueTimeoutSeconds ??
            ctx.officialAgentQueueStatus.value?.queueTimeoutSeconds ??
            300) +
            60) *
          1_000
        : undefined;
    ctx.scheduleIdleTimeout({
      expectedEpoch: ctx.epoch,
      expectedSessionId: ctx.sessionId.value,
      runId,
      ...(event.type === "agent.context_compaction" &&
      event.payload.phase === "started"
        ? { minTimeoutMs: COMPACTION_IDLE_BACKSTOP_MS }
        : queueMinTimeoutMs !== undefined
          ? { minTimeoutMs: queueMinTimeoutMs }
          : {})
    });
  }
  if (!isStreamedTextDelta(event)) {
    // Terminal, retry, tool, and other subagent events are ordering
    // boundaries. Settle every preceding text fragment before applying them.
    ctx.flushPendingAgentTextDelta();
  }
  if (event.type === "subagent.planned") {
    ctx.handleSubagentPlanned(event);
    return;
  }
  if (event.type === "subagent.draw_updated") {
    ctx.handleSubagentDrawUpdated(event);
    return;
  }
  if (subagentEvent) {
    ctx.handleSubagentEvent(event);
    return;
  }
  if (event.type === "agent.user_input_requested") {
    ctx.userInput.receive(event.payload);
    ctx.clearIdleTimer();
    return;
  }
  if (event.type === "agent.steering_delivered") {
    const message = ctx.ensureAssistantMessage(
      runId,
      event.payload.messageId,
      event.payload.runtime,
      event.timestamp
    );
    if (message) appendSteeringNote(message, event.payload);
    ctx.followUps.markDelivered(event.payload.steerId);
    return;
  }
  if (event.type === "agent.queue_status") {
    if (event.payload.status === "queued") {
      const prev =
        ctx.officialAgentQueueStatus.value?.runId === runId
          ? ctx.officialAgentQueueStatus.value
          : null;
      ctx.officialAgentQueueStatus.value = {
        runId,
        hostId: event.payload.hostId ?? prev?.hostId,
        hostName: event.payload.hostName ?? prev?.hostName,
        position: event.payload.position ?? prev?.position ?? 1,
        queueLength: event.payload.queueLength ?? prev?.queueLength ?? 1,
        maxConcurrentRuns:
          event.payload.maxConcurrentRuns ?? prev?.maxConcurrentRuns,
        activeRuns: event.payload.activeRuns ?? prev?.activeRuns,
        estimatedWaitSeconds: event.payload.estimatedWaitSeconds,
        queueTimeoutSeconds:
          event.payload.queueTimeoutSeconds ?? prev?.queueTimeoutSeconds ?? 300,
        queuedAt: event.payload.queuedAt ?? prev?.queuedAt ?? event.timestamp
      };
    } else if (event.payload.status === "dequeued") {
      if (ctx.officialAgentQueueStatus.value?.runId === runId) {
        ctx.officialAgentQueueStatus.value = null;
      }
    } else if (event.payload.status === "cancelled") {
      if (ctx.officialAgentQueueStatus.value?.runId === runId) {
        ctx.officialAgentQueueStatus.value = null;
      }
      if (event.payload.reason === "user_cancelled") {
        uiMessage.info(officialAgentT("queueCancelledNotice"));
      }
    }
    return;
  }
  if (
    event.type === "agent.message_delta" ||
    event.type === "agent.thinking_delta" ||
    event.type === "agent.message_completed"
  ) {
    if (ctx.officialAgentQueueStatus.value?.runId === runId) {
      ctx.officialAgentQueueStatus.value = null;
    }
    ctx.userInput.clearSubmitted(runId);
  }
  if (event.type === "agent.evaluation_snapshot") {
    const message = ctx.ensureAssistantMessage(
      runId,
      event.payload.messageId,
      event.payload.runtime,
      event.timestamp
    );
    if (message) {
      const parsedEvaluation = parseAgentEvaluationSnapshot(
        event.payload.snapshot
      );
      if (parsedEvaluation) {
        message.evaluationSnapshot = parsedEvaluation;
      }
    }
    return;
  }
  if (event.type === "agent.turn_started") {
    ctx.handleTurnStarted(event);
    return;
  }
  if (event.type === "agent.retry_scheduled") {
    ctx.handleRetryScheduled(event);
    return;
  }
  if (event.type === "agent.context_compaction") {
    const message = ctx.ensureAssistantMessage(
      runId,
      event.payload.messageId,
      event.payload.runtime,
      event.timestamp
    );
    if (message) {
      applyContextCompactionEvent(
        message,
        event.payload,
        event.id,
        event.timestamp
      );
      if (
        event.payload.phase === "completed" &&
        event.payload.tokensAfter !== undefined
      ) {
        message.contextTokens = event.payload.tokensAfter;
      }
    }
    if (event.payload.phase === "failed") {
      uiMessage.warning(
        t("contextCompactionFailedTheOriginalContextWasPreserved", {
          value: formatModelProviderError(
            event.payload.errorMessage ?? t("unknownReason")
          )
        }),
        { duration: 6_000 }
      );
    }
    return;
  }
  if (
    event.type === "agent.message_delta" ||
    event.type === "agent.thinking_delta"
  ) {
    if (!ctx.acceptsRetryActivity(runId, event.timestamp)) return;
    ctx.queueAgentTextDelta(event);
    return;
  }
  if (event.type === "agent.usage_observed") {
    const context = event.payload.context;
    if (
      event.payload.status !== "completed" ||
      (!event.payload.hadToolCall && !context) ||
      event.payload.parentToolCallId ||
      event.payload.subagentRunId
    ) {
      return;
    }
    if (!ctx.acceptsRetryActivity(runId, event.timestamp)) return;
    const message = ctx.ensureAssistantMessage(
      runId,
      event.payload.messageId,
      event.payload.runtime,
      event.timestamp
    );
    if (message && context) {
      // The provider measured its own window; token totals would overcount.
      message.contextTokens = context.usedTokens;
      message.contextWindow = context.contextWindow;
    } else if (message) {
      message.contextTokens = contextTokensFromUsage(event.payload.usage) ?? 0;
    }
    return;
  }
  if (
    event.type === "tool.call_stream" ||
    event.type === "tool.call_requested" ||
    event.type === "tool.execution_completed"
  ) {
    handleToolEvent(ctx, event);
    return;
  }
  if (event.type === "agent.message_completed") {
    if (!ctx.acceptsRetryActivity(runId, event.timestamp)) return;
    const message = lateTerminalEvent
      ? ctx.assistantMessageForRun(runId)
      : ctx.ensureAssistantMessage(
          runId,
          event.payload.messageId,
          event.payload.runtime,
          event.timestamp
        );
    if (!message) {
      return;
    }
    message.content = event.payload.content;
    const steps = (message.processingSteps ??= []);
    // afterRun compaction is emitted before message_completed, although the
    // final model output happened first. Keep that output before its marker.
    let insertAt = steps.length;
    while (insertAt > 0) {
      const step = steps[insertAt - 1];
      if (
        step?.type !== "compaction" ||
        !message.contextCompactions?.some(
          (item) => item.id === step.compactionId && item.reason === "idle"
        )
      ) {
        break;
      }
      insertAt -= 1;
    }
    const outputAt = steps[insertAt]?.createdAt ?? event.timestamp;
    if (event.payload.thinking?.trim() && !message.thinking) {
      message.thinking = event.payload.thinking;
      const thinkingAt =
        steps[insertAt - 1]?.type === "response" ? insertAt - 1 : insertAt;
      steps.splice(thinkingAt, 0, {
        id: `${event.id}_thinking`,
        type: "thinking",
        content: event.payload.thinking,
        createdAt: outputAt
      });
      insertAt += 1;
    }
    const lastStep = steps[insertAt - 1];
    if (event.payload.content) {
      if (lastStep?.type === "response") {
        // The terminal payload contains the final assistant turn only. Earlier
        // response turns may have been followed by tools, so keep them as
        // separate chronological steps and replace only the final turn.
        lastStep.content = event.payload.content;
      } else {
        steps.splice(insertAt, 0, {
          id: `${event.id}_response`,
          type: "response",
          content: event.payload.content,
          createdAt: outputAt
        });
      }
    }
    ctx.finalizeRunningSubagents(
      message,
      "error",
      event.timestamp,
      t("theParentAgentCompletedButSubtasksDidNotReturn")
    );
    finalizeUnfinishedMessageTools(
      message,
      event.timestamp,
      t("theAgentCompletedButToolCallsDidNotReturn")
    );
    message.status = "completed";
    message.activityOnly = false;
    if (message.processingStartedAt) {
      message.processingCompletedAt = event.timestamp;
    }
    message.runtime = event.payload.runtime;
    if (event.payload.usage !== undefined) {
      message.usage = event.payload.usage;
      // Completion carries usage from before afterRun compaction. A
      // provider-reported window reading stays authoritative.
      if (message.contextWindow === undefined) {
        message.contextTokens =
          completedIdleCompactionTokens(message) ??
          contextTokensFromUsage(event.payload.usage) ??
          0;
      }
    }
    if (lateTerminalEvent) {
      delete message.errorMessage;
      return;
    }
    ctx.officialAgentErrorAction.value = null;
    ctx.finishRun(runId);
    return;
  }
  if (event.type !== "agent.error") {
    return;
  }
  if (lateTerminalEvent) {
    if (event.payload.code === "pi_agent.aborted") {
      ctx.markRunStopped(runId, event.payload.runtime);
      const message = ctx.assistantMessageForRun(runId);
      if (message) delete message.errorMessage;
    } else {
      ctx.markRunError(runId, event.payload.message, event.payload.runtime);
    }
    return;
  }
  if (ctx.officialAgentQueueStatus.value?.runId === runId) {
    ctx.officialAgentQueueStatus.value = null;
  }
  if (event.payload.code === "pi_agent.aborted") {
    ctx.markRunStopped(runId, event.payload.runtime);
    ctx.conversationError.value = null;
    ctx.officialAgentErrorAction.value = null;
    ctx.finishRun(runId);
    return;
  }
  if (
    event.payload.details?.billingMode === "site_cny" ||
    event.payload.code === "official_agent.site_insufficient_balance" ||
    event.payload.code === "official_agent.all_projects_busy" ||
    event.payload.code === "official_agent.project_limit_exceeded"
  ) {
    ctx.officialAgentErrorAction.value = null;
  } else if (
    event.payload.code === "official_agent.insufficient_balance" ||
    event.payload.code === "official_agent.quota_exceeded"
  ) {
    ctx.officialAgentErrorAction.value = "transfer";
  } else if (event.payload.code.startsWith("official_agent.")) {
    ctx.officialAgentErrorAction.value = "agent_settings";
  } else {
    ctx.officialAgentErrorAction.value = null;
  }
  ctx.markRunError(runId, event.payload.message, event.payload.runtime);
  ctx.conversationError.value = formatModelProviderError(event.payload.message);
  ctx.finishRun(runId);
}
