import {
  localAgentT,
  localNames,
  isLocalSdk,
  localSelectedModel
} from "../useLocalAgentSetup";
import { formatError, getErrorCode, getErrorDetail } from "../../i18n/errors";
import { createScopedTranslator } from "../../i18n";
import { preparePromptContext } from "./request-context";
import type { AgentConversationContext } from "./context";
import type {
  ExtrasChatTask,
  UserPromptAttachment,
  WorkspaceRuntimeContext
} from "@deepwrite/contracts";
import type {
  ChatMessage,
  ConversationMessageRewriteRequest
} from "../../types/conversation";
import type { WorkspaceDocument } from "../../types/workspace";
import { conversationPromptError } from "../../utils/conversationPromptBudget";
import { workspaceWebSearchPromptFields } from "./web-search";
import { buildConversationRestore } from "./history";
import {
  cancelContextCompaction,
  pendingContextCompaction
} from "./context-compaction";
import {
  conversationMessageRewriteIsCurrent,
  prepareConversationMessageRewrite
} from "./history-rewrite";
import type { WorkspaceContextAttachments } from "./types";
import {
  claimPendingActivityPlaceholder,
  createPendingAssistantMessage,
  discardPendingAssistantMessage
} from "./message-identity";
import { id, rememberBounded } from "./shared";
import { cloneChatTask, submitConversationTurn } from "./send-transport";
import { collectProposalSettlements } from "./proposal-settlements";
import { antigravityErrorText, antigravityT } from "../antigravityLabels";
import { antigravitySelectionMissing } from "../useAntigravitySetup";
import {
  countPendingEditReviews,
  hasRecoverableAutomaticPendingEdits
} from "./pending-review";

const t = createScopedTranslator("workspace.sendMessage");
const modelT = createScopedTranslator("workspace.conversationModelOptions");

type SendMessageContext = Pick<
  AgentConversationContext,
  | "options"
  | "messages"
  | "draft"
  | "conversationError"
  | "officialAgentQueueStatus"
  | "officialAgentErrorAction"
  | "isBusy"
  | "hasPendingEditReview"
  | "deferredPersistenceSessions"
  | "resetTransientConversationState"
  | "unconfirmedUserMessageId"
  | "epoch"
  | "sessionId"
  | "sessionsRequiringHistoryReplacement"
  | "attemptSequence"
  | "agentTeamMode"
  | "runPersistenceBatch"
  | "pendingAttemptId"
  | "approvalModeByAttempt"
  | "approvalMode"
  | "submitting"
  | "scheduleIdleTimeout"
  | "configuredModels"
  | "externalAgent"
  | "selectedModelId"
  | "thinkingLevel"
  | "temperature"
  | "webSearchEnabled"
  | "observedRunByAttempt"
  | "failProtocol"
  | "messageMutations"
  | "runMessageIds"
  | "clearIdleTimer"
  | "finishedRunIds"
  | "runtime"
  | "rememberRunApprovalMode"
  | "activeRunId"
  | "markRunError"
  | "queuedDispatch"
  | "nextApprovalMode"
  | "nextAgentTeamMode"
  | "nextVirtualDirectoryBookId"
>;
export async function sendMessage(
  ctx: SendMessageContext,
  activeDocument: WorkspaceDocument | null,
  workspaceDocuments: WorkspaceDocument[] = [],
  attachments: WorkspaceContextAttachments = {},
  promptAttachments: UserPromptAttachment[] = [],
  contextOverride?: WorkspaceRuntimeContext,
  chatTask?: ExtrasChatTask,
  rewriteRequest?: ConversationMessageRewriteRequest
): Promise<void> {
  const api = ctx.options.api();
  const preparedRewrite = rewriteRequest
    ? prepareConversationMessageRewrite(ctx.messages.value, rewriteRequest)
    : undefined;
  if (rewriteRequest && !preparedRewrite) {
    return;
  }
  // Vue refs wrap objects in proxies, which Electron IPC cannot structured-clone.
  // Normalize at the API boundary so callers cannot accidentally leak proxies.
  const requestAttachments = preparedRewrite
    ? []
    : promptAttachments.map((attachment) => ({
        ...attachment
      }));
  const requestChatTask = chatTask ? cloneChatTask(chatTask) : undefined;
  // A queued follow-up brings its own words; the draft may hold the next one.
  const queued = preparedRewrite ? null : ctx.queuedDispatch;
  const content =
    preparedRewrite?.content ??
    (queued?.content ||
      ctx.draft.value.trim() ||
      (requestAttachments.length
        ? t("pleaseReadAndAnalyzeTheAttachmentsIUploaded")
        : ""));
  if (!api) {
    ctx.conversationError.value = t(
      "theBrowserPreviewHasNoDesktopAgentRuntimeStart"
    );
    return;
  }
  if (
    !content ||
    ctx.isBusy.value ||
    ctx.deferredPersistenceSessions.value.has(ctx.sessionId.value)
  ) {
    return;
  }
  if (
    ctx.hasPendingEditReview.value &&
    hasRecoverableAutomaticPendingEdits(ctx.messages.value) &&
    ctx.options.onRecoverAutomaticEdits
  ) {
    await ctx.options.onRecoverAutomaticEdits();
    if (
      ctx.hasPendingEditReview.value &&
      !ctx.isBusy.value &&
      !ctx.deferredPersistenceSessions.value.has(ctx.sessionId.value)
    ) {
      ctx.options.onContextWarning?.(
        t("reviewBlocksSendAfterRecovery", {
          count: countPendingEditReviews(ctx.messages.value)
        })
      );
      return;
    }
  }
  if (
    ctx.isBusy.value ||
    ctx.hasPendingEditReview.value ||
    ctx.deferredPersistenceSessions.value.has(ctx.sessionId.value)
  ) {
    return;
  }
  const activeExternalAgent = ctx.externalAgent.value;
  if (activeExternalAgent && isLocalSdk(activeExternalAgent.provider)) {
    if (!localSelectedModel(activeExternalAgent)) {
      ctx.conversationError.value = localAgentT("blocked", {
        name: localNames[activeExternalAgent.provider]
      });
      return;
    }
    if (requestAttachments.some((attachment) => attachment.kind === "image")) {
      ctx.conversationError.value = localAgentT("image");
      return;
    }
  }
  if (
    !requestChatTask &&
    activeExternalAgent?.provider === "antigravity" &&
    !ctx.options.experimentalAntigravityEnabled?.()
  ) {
    ctx.conversationError.value = antigravityT("enableHelp");
    return;
  }
  if (
    !requestChatTask &&
    activeExternalAgent?.provider === "antigravity" &&
    antigravitySelectionMissing(activeExternalAgent)
  ) {
    ctx.conversationError.value = antigravityT("model_missing");
    return;
  }
  if (requestChatTask && activeExternalAgent) {
    ctx.conversationError.value = antigravityT(
      activeExternalAgent.provider === "official-agent"
        ? "officialAgentUnsupportedWorkspace"
        : "unsupportedWorkspace"
    );
    return;
  }
  const promptError = conversationPromptError(
    content,
    ctx.options.contextCompactionBudgetTokens?.(),
    requestAttachments
  );
  if (promptError) {
    ctx.conversationError.value = promptError;
    return;
  }
  if (preparedRewrite) {
    ctx.resetTransientConversationState("rewrite");
  }
  const persistenceRetryIndex = ctx.unconfirmedUserMessageId
    ? ctx.messages.value.findIndex(
        (message) => message.id === ctx.unconfirmedUserMessageId
      )
    : -1;
  const priorMessages = preparedRewrite
    ? ctx.messages.value.slice(0, preparedRewrite.targetIndex)
    : persistenceRetryIndex >= 0
      ? ctx.messages.value.slice(0, persistenceRetryIndex)
      : ctx.messages.value;
  const proposalSettlements = chatTask
    ? undefined
    : collectProposalSettlements(priorMessages);
  let conversationRestore: ReturnType<typeof buildConversationRestore>;
  try {
    conversationRestore = buildConversationRestore(priorMessages);
  } catch (error) {
    ctx.conversationError.value = formatError(
      error,
      t("couldNotRestoreHistory")
    );
    return;
  }
  const sendEpoch = ctx.epoch;
  const sendSessionId = ctx.sessionId.value;
  const replaceConversationHistory = Boolean(
    preparedRewrite ||
    ctx.sessionsRequiringHistoryReplacement.has(sendSessionId)
  );
  const attemptId = ++ctx.attemptSequence;
  const virtualDirectoryBookId = ctx.nextVirtualDirectoryBookId;
  const requestedAgentTeamMode =
    ctx.nextAgentTeamMode ?? ctx.agentTeamMode.value;
  const preparedContext = preparePromptContext(
    ctx,
    api,
    activeDocument,
    workspaceDocuments,
    attachments,
    contextOverride,
    requestChatTask !== undefined,
    sendEpoch,
    sendSessionId
  );
  const resolvedContext =
    preparedContext instanceof Promise
      ? await preparedContext
      : preparedContext;
  if (!resolvedContext) return;
  const { contextSnapshot } = resolvedContext;
  const externalAgent = ctx.externalAgent.value;
  const selectedModelId = ctx.selectedModelId.value;
  const selectedModel = ctx.configuredModels.value.find(
    (model) => model.id === selectedModelId
  );
  const siteAgent =
    !externalAgent && selectedModel?.executionMode === "official_agent";
  const supportsExternalAgent = Boolean(
    !requestChatTask &&
    (contextSnapshot?.shortWorkspace ||
      contextSnapshot?.scriptWorkspace ||
      contextSnapshot?.wemediaWorkspace ||
      contextSnapshot?.academicWorkspace ||
      contextSnapshot?.mysteryWorkspace ||
      contextSnapshot?.longWorkspace)
  );
  if (siteAgent && (!supportsExternalAgent || virtualDirectoryBookId)) {
    ctx.conversationError.value = modelT("workRequired");
    return;
  }
  if (externalAgent && !supportsExternalAgent) {
    ctx.conversationError.value = antigravityT(
      externalAgent.provider === "official-agent"
        ? "officialAgentUnsupportedWorkspace"
        : "unsupportedWorkspace"
    );
    return;
  }
  if (
    preparedRewrite &&
    !conversationMessageRewriteIsCurrent(ctx.messages.value, preparedRewrite)
  ) {
    return;
  }
  const userMessage: ChatMessage = {
    id: persistenceRetryIndex >= 0 ? ctx.unconfirmedUserMessageId! : id("user"),
    role: "user",
    content,
    createdAt: new Date().toISOString(),
    ...(requestAttachments.length
      ? {
          attachments: requestAttachments.map((attachment) => ({
            id: attachment.id,
            name: attachment.name,
            kind: attachment.kind,
            mediaType: attachment.mediaType,
            size: attachment.size,
            ...(attachment.kind === "text" && attachment.truncated
              ? { truncated: true }
              : {})
          }))
        }
      : {}),
    status: "completed"
  };
  const pendingRuntime = siteAgent
    ? {
        provider: "official-agent",
        model: selectedModel.modelId,
        mode: "provider" as const,
        configId: selectedModel.id
      }
    : externalAgent
      ? {
          provider: externalAgent.provider,
          model: externalAgent.model,
          mode: "provider" as const
        }
      : undefined;
  let pendingAssistantId: string | undefined;
  if (preparedRewrite) {
    ctx.runPersistenceBatch(() => {
      ctx.messages.value.splice(preparedRewrite.targetIndex);
      ctx.messages.value.push(userMessage);
      pendingAssistantId = createPendingAssistantMessage(
        ctx,
        pendingRuntime
      ).id;
    });
    ctx.sessionsRequiringHistoryReplacement.add(sendSessionId);
  } else {
    if (persistenceRetryIndex >= 0)
      ctx.messages.value.splice(persistenceRetryIndex, 1, userMessage);
    else ctx.messages.value.push(userMessage);
    pendingAssistantId = createPendingAssistantMessage(ctx, pendingRuntime).id;
    if (queued) queued.markSent();
    else ctx.draft.value = "";
  }
  ctx.unconfirmedUserMessageId = userMessage.id;
  ctx.conversationError.value = null;
  ctx.officialAgentErrorAction.value = null;
  ctx.officialAgentQueueStatus.value = null;
  ctx.pendingAttemptId.value = attemptId;
  ctx.approvalModeByAttempt.set(
    attemptId,
    ctx.nextApprovalMode ?? ctx.approvalMode.value
  );
  ctx.nextApprovalMode = null;
  ctx.nextAgentTeamMode = null;
  ctx.nextVirtualDirectoryBookId = null;
  ctx.submitting.value = true;
  ctx.scheduleIdleTimeout({
    expectedEpoch: sendEpoch,
    expectedSessionId: sendSessionId,
    attemptId
  });
  let savedBeforeSending = !ctx.options.flushPersistence;
  try {
    if (ctx.options.flushPersistence) {
      await ctx.options.flushPersistence({ allowDeferred: true });
      savedBeforeSending = true;
      if (
        ctx.epoch !== sendEpoch ||
        ctx.sessionId.value !== sendSessionId ||
        ctx.pendingAttemptId.value !== attemptId
      ) {
        discardPendingAssistantMessage(ctx, pendingAssistantId);
        return;
      }
    }
    ctx.unconfirmedUserMessageId = undefined;
    const compaction =
      externalAgent || siteAgent
        ? undefined
        : pendingContextCompaction(sendSessionId);
    const turn = {
      sessionId: sendSessionId,
      message: content,
      history: conversationRestore.history,
      ...(conversationRestore.checkpoint
        ? { checkpoint: conversationRestore.checkpoint }
        : {}),
      ...(compaction ? { compaction: { ...compaction } } : {}),
      replaceHistory: replaceConversationHistory,
      attachments: requestAttachments,
      model: externalAgent
        ? {}
        : {
            ...(selectedModelId ? { modelId: selectedModelId } : {}),
            ...(ctx.thinkingLevel.value === "off"
              ? {
                  thinkingLevel: "off" as const,
                  ...(selectedModel && !siteAgent
                    ? { temperature: ctx.temperature.value }
                    : {})
                }
              : { thinkingLevel: ctx.thinkingLevel.value })
          }
    };
    const accepted = await submitConversationTurn(
      api,
      turn,
      requestChatTask
        ? { chatTask: requestChatTask }
        : {
            workspace: {
              writeApprovalMode: ctx.approvalModeByAttempt.get(attemptId),
              ...(virtualDirectoryBookId ? { virtualDirectoryBookId } : {}),
              ...(proposalSettlements ? { proposalSettlements } : {}),
              ...(contextSnapshot?.shortWorkspace ||
              contextSnapshot?.scriptWorkspace ||
              contextSnapshot?.longWorkspace ||
              contextSnapshot?.wemediaWorkspace ||
              contextSnapshot?.academicWorkspace
                ? { agentTeamMode: requestedAgentTeamMode }
                : {}),
              ...(externalAgent
                ? { externalAgent: { ...externalAgent } }
                : siteAgent
                  ? {}
                  : workspaceWebSearchPromptFields(ctx.webSearchEnabled.value)),
              ...(contextSnapshot ? { workspaceContext: contextSnapshot } : {})
            }
          }
    );
    if (replaceConversationHistory && accepted.sessionId === sendSessionId) {
      ctx.sessionsRequiringHistoryReplacement.delete(sendSessionId);
    }
    if (compaction && accepted.sessionId === sendSessionId) {
      cancelContextCompaction(sendSessionId);
    }
    if (
      ctx.epoch !== sendEpoch ||
      ctx.sessionId.value !== sendSessionId ||
      ctx.pendingAttemptId.value !== attemptId
    ) {
      if (accepted.sessionId === sendSessionId) {
        void api.session
          .abort({
            sessionId: accepted.sessionId,
            runId: accepted.runId
          })
          .catch(() => undefined);
      }
      discardPendingAssistantMessage(ctx, pendingAssistantId);
      return;
    }
    if (accepted.sessionId !== sendSessionId) {
      const observedRunId = ctx.observedRunByAttempt.get(attemptId);
      if (observedRunId) {
        ctx.failProtocol(
          observedRunId,
          t("theAgentAcceptanceResponseReturnedTheWrongSessionId"),
          accepted.runtime
        );
      }
      ctx.pendingAttemptId.value = null;
      ctx.approvalModeByAttempt.delete(attemptId);
      ctx.submitting.value = false;
      ctx.clearIdleTimer();
      discardPendingAssistantMessage(ctx, pendingAssistantId);
      ctx.conversationError.value = t(
        "theAgentAcceptanceResponseReturnedTheWrongSessionId"
      );
      return;
    }
    const observedRunId = ctx.observedRunByAttempt.get(attemptId);
    if (observedRunId && observedRunId !== accepted.runId) {
      ctx.failProtocol(
        observedRunId,
        t("theAgentAcceptanceResponseHasADifferentRunId"),
        accepted.runtime
      );
      ctx.pendingAttemptId.value = null;
      ctx.observedRunByAttempt.delete(attemptId);
      ctx.approvalModeByAttempt.delete(attemptId);
      rememberBounded(ctx.finishedRunIds, accepted.runId);
      return;
    }
    ctx.runtime.value = accepted.runtime;
    const acceptedApprovalMode = ctx.approvalModeByAttempt.get(attemptId);
    if (acceptedApprovalMode) {
      ctx.rememberRunApprovalMode(accepted.runId, acceptedApprovalMode);
    }
    ctx.pendingAttemptId.value = null;
    ctx.observedRunByAttempt.delete(attemptId);
    ctx.approvalModeByAttempt.delete(attemptId);
    ctx.submitting.value = false;
    claimPendingActivityPlaceholder(ctx, accepted.runId, accepted.runtime);
    if (!ctx.finishedRunIds.has(accepted.runId)) {
      ctx.activeRunId.value = accepted.runId;
      ctx.scheduleIdleTimeout({
        expectedEpoch: sendEpoch,
        expectedSessionId: sendSessionId,
        runId: accepted.runId
      });
    } else {
      ctx.clearIdleTimer();
    }
  } catch (error: unknown) {
    if (
      ctx.epoch !== sendEpoch ||
      ctx.sessionId.value !== sendSessionId ||
      ctx.pendingAttemptId.value !== attemptId
    ) {
      discardPendingAssistantMessage(ctx, pendingAssistantId);
      return;
    }
    const rejectionCode = getErrorCode(error);
    if (queued) queued.failed = true;
    else if (
      !ctx.draft.value &&
      (ctx.unconfirmedUserMessageId === userMessage.id ||
        (!preparedRewrite &&
          (externalAgent || siteAgent) &&
          (rejectionCode?.startsWith("local_agent.") ||
            rejectionCode === "agent.work_busy" ||
            rejectionCode === "antigravity.disabled" ||
            rejectionCode?.startsWith("official_agent."))))
    ) {
      ctx.unconfirmedUserMessageId = userMessage.id;
      ctx.draft.value = content;
    }
    const officialRejection = rejectionCode?.startsWith("official_agent.");
    if (externalAgent?.provider === "official-agent" && officialRejection) {
      ctx.officialAgentErrorAction.value = "agent_settings";
    }
    const failureHeadline = t(
      savedBeforeSending
        ? "theAgentRequestCouldNotBeAccepted"
        : "couldNotSaveBeforeSending"
    );
    // Main rejects with the concrete reason (e.g. a team member's unknown
    // model); the headline alone would hide it.
    const rejectionDetail =
      rejectionCode === "ipc.agent_command_failed"
        ? getErrorDetail(error)
        : undefined;
    const messageText =
      !externalAgent && officialRejection
        ? (getErrorDetail(error) ?? failureHeadline)
        : rejectionCode?.startsWith("antigravity.")
          ? antigravityErrorText(error)
          : rejectionDetail
            ? `${failureHeadline} ${rejectionDetail}`
            : formatError(error, failureHeadline);
    const observedRunId = ctx.observedRunByAttempt.get(attemptId);
    if (observedRunId) {
      ctx.markRunError(
        observedRunId,
        messageText,
        ctx.runtime.value ?? undefined
      );
      if (ctx.activeRunId.value === observedRunId) {
        ctx.activeRunId.value = null;
      }
    }
    ctx.pendingAttemptId.value = null;
    ctx.observedRunByAttempt.delete(attemptId);
    ctx.approvalModeByAttempt.delete(attemptId);
    ctx.submitting.value = false;
    ctx.clearIdleTimer();
    discardPendingAssistantMessage(ctx, pendingAssistantId);
    ctx.conversationError.value = messageText;
  }
}
