import {
  countPendingEditReviews,
  createAcceptingWatchdog,
  hasOnlyRecoverableAutomaticPendingEdits
} from "./agent-conversation/pending-review";
import { createPersistenceJournal } from "./agent-conversation/persistence-journal";
import { createHistoryLoader } from "./agent-conversation/history-loading";
import { createHistoryManagement } from "./agent-conversation/history-management";
import { evictStoredConversations } from "./agent-conversation/persistence-history";
import { computed, ref } from "vue";
import { createConversationStopper } from "./agent-conversation/run-stopping";
import {
  createAgentConversationState,
  type AgentConversationContext
} from "./agent-conversation/context";
import { bindConversationOperations } from "./agent-conversation/bind-operations";
import { createConversationHistory } from "./agent-conversation/conversation-history";
import { watchConversationPersistence } from "./agent-conversation/persistence-watch";
import { createAgentUserInputController } from "./agent-conversation/user-input";
import { rememberBounded } from "./agent-conversation/shared";
import { createWriteApprovalWatcher } from "./agent-conversation/write-approval";
import { createFollowUpQueue } from "./agent-conversation/follow-up-queue";
import type {
  AgentConversationController,
  UseAgentConversationOptions
} from "./agent-conversation/types";
export type {
  AgentConversationController,
  AgentConversationPersistenceRecord,
  AgentConversationPersistenceSnapshot,
  AgentConversationHistorySnapshot,
  AgentRunSettings,
  ConversationStorage,
  UseAgentConversationOptions,
  WorkspaceContextAttachments
} from "./agent-conversation/types";

export function useAgentConversation(
  options: UseAgentConversationOptions
): AgentConversationController {
  const ctx = createAgentConversationState(options) as AgentConversationContext;
  bindConversationOperations(ctx);
  ctx.userInput = createAgentUserInputController({
    api: options.api,
    onResume(runId) {
      if (ctx.activeRunId.value !== runId) return;
      ctx.scheduleIdleTimeout({
        expectedEpoch: ctx.epoch,
        expectedSessionId: ctx.sessionId.value,
        runId
      });
    },
    onRunInactive(runId, message) {
      if (ctx.activeRunId.value !== runId) return;
      rememberBounded(ctx.runsAwaitingTerminalEvent, runId);
      ctx.markRunError(runId, message);
      ctx.finishRun(runId);
    },
    onError(message) {
      ctx.conversationError.value = message;
    }
  });
  const writeApproval = createWriteApprovalWatcher({
    messages: ctx.messages,
    userInput: ctx.userInput,
    approvalMode: ctx.approvalMode,
    saveGraph: async (card) => {
      const { saveGraphCard } =
        await import("./agent-conversation/graph-approval");
      await saveGraphCard(card);
    }
  });
  ctx.isBusy = computed(
    () =>
      ctx.pendingAttemptId.value !== null ||
      ctx.submitting.value ||
      ctx.historyOperationPending.value ||
      ctx.activeRunId.value !== null
  );
  ctx.hasPendingEditReview = computed(
    () => countPendingEditReviews(ctx.messages.value) > 0
  );
  const sendBlockedByReview = computed(
    () =>
      ctx.hasPendingEditReview.value &&
      !(
        Boolean(options.onRecoverAutomaticEdits) &&
        hasOnlyRecoverableAutomaticPendingEdits(ctx.messages.value)
      )
  );
  ctx.canSend = computed(
    () =>
      Boolean(options.api()) &&
      !ctx.isBusy.value &&
      !ctx.deferredPersistenceSessions.value.has(ctx.sessionId.value) &&
      !sendBlockedByReview.value &&
      ctx.draft.value.trim().length > 0
  );
  ctx.canSendAttachments = computed(
    () =>
      Boolean(options.api()) &&
      !ctx.isBusy.value &&
      !ctx.deferredPersistenceSessions.value.has(ctx.sessionId.value) &&
      !sendBlockedByReview.value
  );
  ctx.canRewriteHistory = computed(
    () =>
      Boolean(options.api()) &&
      !ctx.isBusy.value &&
      !ctx.deferredPersistenceSessions.value.has(ctx.sessionId.value) &&
      !ctx.hasPendingEditReview.value
  );
  ctx.canStop = computed(
    () =>
      Boolean(options.api()) &&
      ctx.activeRunId.value !== null &&
      !ctx.stopping.value
  );
  ctx.followUps = createFollowUpQueue(ctx);
  const stopAcceptingWatchdog = createAcceptingWatchdog(ctx);
  ctx.history = createConversationHistory({
    ...ctx,
    createdAt: ctx.currentCreatedAt,
    updatedAt: ctx.currentUpdatedAt
  });
  ctx.persistenceJournal = createPersistenceJournal(ctx);
  const historyLoader = createHistoryLoader(ctx);
  const historyManagement = createHistoryManagement(ctx, historyLoader);
  ctx.stopPersistenceWatch = watchConversationPersistence(
    ctx.messageMutations,
    [
      ctx.sessionId,
      ctx.draft,
      ctx.approvalMode,
      ctx.selectedModelId,
      ctx.externalAgent,
      ctx.thinkingLevel,
      ctx.temperature,
      ctx.webSearchEnabled
    ],
    (mutation) => {
      if (
        ctx.applyingPersistenceSnapshot ||
        !ctx.persistenceNotificationsEnabled
      )
        return;
      ctx.persistenceMutationRevision += 1;
      ctx.currentUpdatedAt.value = ctx.nextConversationTimestamp();
      ctx.persistenceJournal.record(mutation);
      if (ctx.persistenceBatchDepth > 0) {
        ctx.persistenceBatchChanged = true;
        return;
      }
      ctx.emitPersistenceSnapshot();
    }
  );
  const { stopGeneration, pendingRemoteStopRunId } = createConversationStopper({
    api: options.api,
    epoch: () => ctx.epoch,
    sessionId: ctx.sessionId,
    activeRunId: ctx.activeRunId,
    stopping: ctx.stopping,
    flushText: ctx.flushPendingAgentTextDelta,
    wasStopped: (runId) =>
      ctx.messages.value.some(
        (message) =>
          message.role === "assistant" &&
          message.runId === runId &&
          message.status === "stopped"
      ),
    stopped: (runId) =>
      ctx.runPersistenceBatch(() => {
        ctx.markRunStopped(runId, ctx.runtime.value ?? undefined);
        ctx.conversationError.value = null;
        ctx.finishRun(runId);
      })
  });
  ctx.stopGeneration = stopGeneration;
  return {
    pendingRemoteStopRunId,
    activeRunId: ctx.activeRunId,
    messages: ctx.messages,
    draft: ctx.draft,
    sessionId: ctx.sessionId,
    approvalMode: ctx.approvalMode,
    agentTeamMode: ctx.agentTeamMode,
    thinkingLevel: ctx.thinkingLevel,
    temperature: ctx.temperature,
    webSearchEnabled: ctx.webSearchEnabled,
    configuredModels: ctx.configuredModels,
    selectedModelId: ctx.selectedModelId,
    externalAgent: ctx.externalAgent,
    selectExternalAgent: ctx.selectExternalAgent,
    startOnDefaultExternalAgent(selection) {
      if (
        !ctx.messages.value.length &&
        !ctx.storedConversations.value.length &&
        !ctx.remoteHistoryItems.value.length
      )
        ctx.startWorkOnDefaultExternalAgent(selection);
    },
    runtime: ctx.runtime,
    conversationError: ctx.conversationError,
    officialAgentQueueStatus: ctx.officialAgentQueueStatus,
    officialAgentErrorAction: ctx.officialAgentErrorAction,
    stopping: ctx.stopping,
    pendingUserInput: computed(() =>
      writeApproval.handledAutomatically.value
        ? null
        : ctx.userInput.request.value
    ),
    submittingUserInput: ctx.userInput.submitting,
    writeApprovalItems: writeApproval.items,
    writeApprovalSubmitFailed: writeApproval.submitFailed,
    retryWriteApproval: writeApproval.retry,
    history: ctx.history,
    isBusy: ctx.isBusy,
    hasPendingEditReview: ctx.hasPendingEditReview,
    canSend: ctx.canSend,
    canSendAttachments: ctx.canSendAttachments,
    canRewriteHistory: ctx.canRewriteHistory,
    canStop: ctx.canStop,
    followUps: ctx.followUps,
    acceptsRunEvent: ctx.acceptsRunEvent,
    approvalModeForRun: ctx.approvalModeForRun,
    runPausesForReview: ctx.runPausesForReview,
    adoptAutomaticApproval: ctx.adoptAutomaticApproval,
    markToolConflict: ctx.markToolConflict,
    getEditProposal: ctx.getEditProposal,
    listEditProposals: ctx.listEditProposals,
    upsertEditProposal: ctx.upsertEditProposal,
    updateEditProposal: ctx.updateEditProposal,
    recordProposalOutcome(sessionId, runId, proposalId, settlement) {
      if (!ctx.persistenceNotificationsEnabled) return;
      const active = sessionId === ctx.sessionId.value;
      const stored = active
        ? undefined
        : ctx.storedConversations.value.find(
            (record) => record.sessionId === sessionId
          );
      const messages = active ? ctx.messages.value : stored?.messages;
      const message = messages?.find(
        (item) => item.role === "assistant" && item.runId === runId
      );
      if (!message) return;
      const previous = message.proposalOutcomes;
      const settledAt = ctx.nextConversationTimestamp();
      const value = [
        ...(previous ?? []).filter((item) => item.proposalId !== proposalId),
        { ...settlement, proposalId, settledAt }
      ];
      message.proposalOutcomes = value;
      if (stored) {
        stored.updatedAt = settledAt;
        ctx.persistenceMutationRevision += 1;
        ctx.persistenceJournal.record(
          {
            type: "field",
            message,
            path: ["proposalOutcomes"],
            previous,
            value,
            removed: false
          },
          sessionId
        );
        ctx.emitPersistenceSnapshot();
      }
    },
    handleEvent: ctx.handleEvent,
    submitUserInput: ctx.userInput.submit,
    sendMessage: ctx.sendMessage,
    resendMessage: ctx.resendMessage,
    sendAssistantMessage: ctx.sendAssistantMessage,
    sendLongMessage: ctx.sendLongMessage,
    resendLongMessage: ctx.resendLongMessage,
    sendMysteryMessage: ctx.sendMysteryMessage,
    resendMysteryMessage: ctx.resendMysteryMessage,
    stopGeneration: ctx.stopGeneration,
    cancelPendingGeneration: ctx.cancelPendingGeneration,
    newConversation: ctx.newConversation,
    selectConversation: ctx.selectConversation,
    openConversation: historyLoader.openConversation,
    restorePersistenceHistory: historyLoader.restorePersistenceHistory,
    ...historyManagement,
    applyModelSettings: ctx.applyModelSettings,
    applyRunSettings: ctx.applyRunSettings,
    selectModel: ctx.selectModel,
    selectThinkingLevel: ctx.selectThinkingLevel,
    selectWebSearchEnabled: ctx.selectWebSearchEnabled,
    selectTemperature: ctx.selectTemperature,
    selectApprovalMode: ctx.selectApprovalMode,
    overrideNextApprovalMode(mode) {
      ctx.nextApprovalMode = mode;
    },
    overrideNextAgentTeamMode(mode) {
      ctx.nextAgentTeamMode = mode;
    },
    overrideNextVirtualDirectoryBook(bookId) {
      ctx.nextVirtualDirectoryBookId = bookId;
    },
    selectAgentTeamMode: ctx.selectAgentTeamMode,
    capturePersistenceSnapshot: ctx.capturePersistenceSnapshot,
    capturePersistenceChanges() {
      ctx.flushPendingAgentTextDelta();
      return ctx.persistenceJournal.capture(
        ctx.deferredPersistenceSessions.value
      );
    },
    acknowledgePersistenceChanges(revision) {
      ctx.persistenceJournal.acknowledge(revision);
      evictStoredConversations(ctx);
    },
    initializePersistenceBaseline: ctx.persistenceJournal.initializeBaseline,
    restorePersistenceSnapshot: ctx.restorePersistenceSnapshot,
    historyHydrating: ref(false),
    holdPersistenceEmits: ctx.holdPersistenceEmits,
    releasePersistenceEmits: ctx.releasePersistenceEmits,
    useSuggestion(value: string): void {
      ctx.draft.value = value;
    },
    dispose(disposeOptions): void {
      // Unsent follow-ups go back into the saved draft rather than vanish.
      const queuedTexts = ctx.followUps.takeTexts();
      ctx.followUps.stop();
      stopAcceptingWatchdog();
      writeApproval.stop();
      if (queuedTexts.length && !disposeOptions?.clearPersistence) {
        ctx.draft.value = [...queuedTexts, ctx.draft.value]
          .filter((text) => text.trim())
          .join("\n");
      }
      ctx.persistenceNotificationsEnabled = false;
      ctx.stopPersistenceWatch();
      // Disposing invalidates the run ownership below. Settle presentation
      // state first so `status: streaming` cannot outlive `activeRunId`.
      ctx.stopStreamingMessages();
      if (disposeOptions?.clearPersistence && ctx.options.onPersistenceRemove) {
        void Promise.resolve().then(() => {
          try {
            ctx.observePersistenceResult(ctx.options.onPersistenceRemove?.());
          } catch {
            ctx.reportPersistenceError();
          }
        });
      }
      ctx.epoch += 1;
      ctx.pendingAttemptId.value = null;
      ctx.activeRunId.value = null;
      ctx.approvalModeByAttempt.clear();
      ctx.approvalModeByRun.clear();
      ctx.sessionsRequiringHistoryReplacement.clear();
      ctx.turnCheckpointByRun.clear();
      ctx.subagentTurnCheckpointByRun.clear();
      ctx.seenTurnIds.clear();
      ctx.seenSubagentTurnIds.clear();
      ctx.stopping.value = false;
      ctx.officialAgentQueueStatus.value = null;
      ctx.officialAgentErrorAction.value = null;
      ctx.userInput.clear();
      ctx.clearIdleTimer();
    }
  };
}
