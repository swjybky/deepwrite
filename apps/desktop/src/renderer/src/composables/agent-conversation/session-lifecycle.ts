import { createScopedTranslator } from "../../i18n";
import type { AgentConversationContext } from "./context";
import { cloneMessage } from "./clone";
import { finalizeUnfinishedMessageTools } from "./attempt-state";
import {
  evictStoredConversations,
  touchStoredConversation
} from "./persistence-history";
import { id } from "./shared";

const t = createScopedTranslator("workspace.sessionLifecycle");

type SessionLifecycleContext = Pick<
  AgentConversationContext,
  | "pendingAttemptId"
  | "activeRunId"
  | "newConversation"
  | "epoch"
  | "unconfirmedUserMessageId"
  | "clearIdleTimer"
  | "submitting"
  | "stopping"
  | "runtime"
  | "conversationError"
  | "officialAgentQueueStatus"
  | "officialAgentErrorAction"
  | "handledEventIds"
  | "finishedRunIds"
  | "runsAwaitingTerminalEvent"
  | "runMessageIds"
  | "turnCheckpointByRun"
  | "subagentTurnCheckpointByRun"
  | "seenTurnIds"
  | "seenSubagentTurnIds"
  | "observedRunByAttempt"
  | "approvalModeByAttempt"
  | "approvalModeByRun"
  | "userInput"
  | "flushPendingAgentTextDelta"
  | "messages"
  | "messageMutations"
  | "finalizeRunningSubagents"
  | "runPersistenceBatch"
  | "stopStreamingMessages"
  | "storeCurrentConversation"
  | "resetTransientConversationState"
  | "nextConversationTimestamp"
  | "sessionId"
  | "configuredModels"
  | "selectedModelId"
  | "thinkingLevel"
  | "hydrateSessionExternalAgent"
  | "inheritExternalAgentForNewSession"
  | "draft"
  | "currentCreatedAt"
  | "currentUpdatedAt"
  | "isBusy"
  | "options"
  | "storedConversations"
  | "storedConversationRecency"
  | "storedConversationSequence"
  | "remoteHistoryItems"
  | "deferredPersistenceSessions"
  | "historyOperationPending"
  | "persistenceJournal"
>;
export function cancelPendingGeneration(ctx: SessionLifecycleContext): boolean {
  if (ctx.pendingAttemptId.value === null || ctx.activeRunId.value !== null) {
    return false;
  }
  ctx.newConversation();
  return true;
}
export function resetTransientConversationState(
  ctx: SessionLifecycleContext,
  reason: "switch-session" | "rewrite" = "switch-session"
): void {
  if (reason === "switch-session") {
    const model = ctx.configuredModels.value.find(
      ({ id }) => id === ctx.selectedModelId.value
    );
    if (model?.executionMode === "official_agent")
      ctx.thinkingLevel.value = "off";
  }
  ctx.epoch += 1;
  ctx.unconfirmedUserMessageId = undefined;
  ctx.clearIdleTimer();
  ctx.submitting.value = false;
  ctx.stopping.value = false;
  ctx.pendingAttemptId.value = null;
  ctx.activeRunId.value = null;
  ctx.runtime.value = null;
  ctx.conversationError.value = null;
  ctx.officialAgentQueueStatus.value = null;
  ctx.officialAgentErrorAction.value = null;
  ctx.handledEventIds.clear();
  ctx.finishedRunIds.clear();
  ctx.runsAwaitingTerminalEvent.clear();
  ctx.runMessageIds.clear();
  ctx.turnCheckpointByRun.clear();
  ctx.subagentTurnCheckpointByRun.clear();
  ctx.seenTurnIds.clear();
  ctx.seenSubagentTurnIds.clear();
  ctx.observedRunByAttempt.clear();
  ctx.approvalModeByAttempt.clear();
  ctx.approvalModeByRun.clear();
  ctx.userInput.clear();
}
export function stopStreamingMessages(ctx: SessionLifecycleContext): void {
  ctx.flushPendingAgentTextDelta();
  const completedAt = new Date().toISOString();
  for (const message of ctx.messages.value) {
    if (message.status !== "streaming") continue;
    message.status = "stopped";
    if (message.retry) delete message.retry;
    ctx.finalizeRunningSubagents(
      message,
      "stopped",
      completedAt,
      t("theConversationWasSwitchedOrClosedSubtasksWereAlso")
    );
    finalizeUnfinishedMessageTools(
      message,
      completedAt,
      t("theConversationWasSwitchedOrClosedBeforeToolCalls")
    );
    for (const run of message.subagentRuns ?? []) {
      if (run.retry) delete run.retry;
    }
    if (message.processingStartedAt && !message.processingCompletedAt) {
      message.processingCompletedAt = completedAt;
    }
  }
}
export function newConversation(ctx: SessionLifecycleContext): void {
  if (ctx.historyOperationPending.value) return;
  ctx.runPersistenceBatch(() => {
    ctx.stopStreamingMessages();
    ctx.storeCurrentConversation();
    ctx.resetTransientConversationState();
    const timestamp = ctx.nextConversationTimestamp();
    const sessionId = id("session");
    ctx.persistenceJournal.registerLocalSession(sessionId);
    ctx.sessionId.value = sessionId;
    ctx.inheritExternalAgentForNewSession();
    ctx.messages.value = [];
    ctx.draft.value = "";
    ctx.currentCreatedAt.value = timestamp;
    ctx.currentUpdatedAt.value = timestamp;
    evictStoredConversations(ctx);
  });
}
export function selectConversation(
  ctx: SessionLifecycleContext,
  nextSessionId: string,
  options: { takeOwnership?: boolean } = {}
): boolean {
  if (nextSessionId === ctx.sessionId.value) return true;
  if (ctx.isBusy.value) return false;
  // A selectable conversation should already be idle. Normalize any stale
  // presentation state before persisting so a detached streaming card cannot
  // be restored without an owning run.
  let selected = false;
  ctx.runPersistenceBatch(() => {
    const outgoingId = ctx.sessionId.value;
    const hadStreaming = ctx.messages.value.some(
      (message) => message.status === "streaming"
    );
    ctx.stopStreamingMessages();
    const outgoingStored = ctx.storedConversations.value.some(
      (conversation) => conversation.sessionId === outgoingId
    );
    if (
      hadStreaming ||
      !outgoingStored ||
      ctx.persistenceJournal.hasPendingChanges(outgoingId)
    ) {
      ctx.storeCurrentConversation();
    } else {
      touchStoredConversation(ctx, outgoingId);
    }
    const selectedConversation = ctx.storedConversations.value.find(
      (conversation) => conversation.sessionId === nextSessionId
    );
    if (!selectedConversation) return;
    ctx.resetTransientConversationState();
    ctx.sessionId.value = selectedConversation.sessionId;
    ctx.hydrateSessionExternalAgent(
      selectedConversation.sessionId,
      selectedConversation.externalAgent
    );
    ctx.messageMutations.replaceLoaded(
      options.takeOwnership
        ? selectedConversation.messages
        : selectedConversation.messages.map(cloneMessage)
    );
    ctx.draft.value = selectedConversation.draft;
    ctx.currentCreatedAt.value = selectedConversation.createdAt;
    ctx.currentUpdatedAt.value = selectedConversation.updatedAt;
    touchStoredConversation(ctx, selectedConversation.sessionId);
    evictStoredConversations(ctx);
    selected = true;
  });
  return selected;
}
