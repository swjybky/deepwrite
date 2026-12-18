import {
  ref,
  shallowRef,
  type ComputedRef,
  type Ref,
  type ShallowRef
} from "vue";
import type {
  AgentRuntimeRef,
  AgentTeamRunMode,
  AgentUserInputRequestedPayload,
  ModelConfig,
  ThinkingLevel
} from "@deepwrite/contracts";
import type {
  AgentApprovalMode,
  ChatMessage,
  ConversationHistoryItem
} from "../../types/conversation";
import { cloneMessage } from "./clone";
import { isRecord } from "@deepwrite/shared";
import { id, validDate } from "./shared";
import { useExternalAgentSelection } from "./external-agent-selection";
import type {
  AgentConversationPersistenceRecord,
  AgentConversationPersistenceSnapshot,
  AgentTurnCheckpoint,
  OfficialAgentErrorAction,
  OfficialAgentQueueState,
  PendingAgentTextDelta,
  PendingSubagentTextDelta,
  PendingToolCallStream,
  SubagentTurnCheckpoint,
  UseAgentConversationOptions
} from "./types";

import type { AgentConversationOperations } from "./operations";
import type { AgentUserInputController } from "./user-input";
import type {
  FollowUpQueueController,
  QueuedDispatch
} from "./follow-up-queue";

import {
  createTrackedMessages,
  type TrackedMessages
} from "./message-mutations";

import type { ConversationPersistenceJournal } from "./persistence-journal";

export interface AgentConversationState extends ReturnType<
  typeof useExternalAgentSelection
> {
  messageMutations: TrackedMessages;
  options: UseAgentConversationOptions;
  storedEnvelope: AgentConversationPersistenceSnapshot | undefined;
  messages: Ref<ChatMessage[]>;
  draft: Ref<string>;
  sessionId: Ref<string>;
  approvalMode: Ref<AgentApprovalMode>;
  agentTeamMode: Ref<AgentTeamRunMode>;
  webSearchEnabled: Ref<boolean>;
  thinkingLevel: Ref<ThinkingLevel>;
  temperature: Ref<number>;
  configuredModels: Ref<ModelConfig[]>;
  defaultModelId: Ref<string>;
  selectedModelId: Ref<string>;
  runtime: Ref<AgentRuntimeRef | null>;
  conversationError: Ref<string | null>;
  officialAgentQueueStatus: Ref<OfficialAgentQueueState | null>;
  officialAgentErrorAction: Ref<OfficialAgentErrorAction | null>;
  pendingUserInput: Ref<AgentUserInputRequestedPayload | null>;
  submittingUserInput: Ref<boolean>;
  storedConversations: ShallowRef<AgentConversationPersistenceRecord[]>;
  storedConversationRecency: Map<string, number>;
  storedConversationSequence: number;
  remoteHistoryItems: ShallowRef<ConversationHistoryItem[]>;
  historyOperationPending: Ref<boolean>;
  deferredPersistenceSessions: ShallowRef<ReadonlySet<string>>;
  currentCreatedAt: Ref<string>;
  currentUpdatedAt: Ref<string>;
  submitting: Ref<boolean>;
  stopping: Ref<boolean>;
  activeRunId: Ref<string | null>;
  handledEventIds: Set<string>;
  finishedRunIds: Set<string>;
  runsAwaitingTerminalEvent: Set<string>;
  runMessageIds: Map<string, string>;
  turnCheckpointByRun: Map<string, AgentTurnCheckpoint>;
  subagentTurnCheckpointByRun: Map<string, SubagentTurnCheckpoint>;
  seenTurnIds: Set<string>;
  seenSubagentTurnIds: Set<string>;
  observedRunByAttempt: Map<number, string>;
  /** Applies to the next send only, and never touches `approvalMode`. */
  nextApprovalMode: AgentApprovalMode | null;
  /** Applies to the next send only, and never touches `agentTeamMode`. */
  nextAgentTeamMode: AgentTeamRunMode | null;
  nextVirtualDirectoryBookId: string | null;
  approvalModeByAttempt: Map<number, AgentApprovalMode>;
  approvalModeByRun: Map<string, AgentApprovalMode>;
  sessionsRequiringHistoryReplacement: Set<string>;
  pendingAttemptId: Ref<number | null>;
  hasRunSettingsPreference: boolean;
  modelSettingsApplied: boolean;
  conversationClock: number;
  epoch: number;
  attemptSequence: number;
  unconfirmedUserMessageId: string | undefined;
  idleTimer: number | undefined;
  persistenceErrorReported: boolean;
  persistenceMutationRevision: number;
  persistenceBatchDepth: number;
  persistenceBatchChanged: boolean;
  applyingPersistenceSnapshot: boolean;
  persistenceNotificationsEnabled: boolean;
  persistenceEmitHold: number;
  persistenceEmitPending: boolean;
  pendingAgentTextDelta: PendingAgentTextDelta | undefined;
  /** Coalesced tool argument deltas held until the next frame. */
  pendingToolCallStreams: PendingToolCallStream[];
  /** Keyed by parent run and child run. */
  pendingSubagentTextDeltas: Map<string, PendingSubagentTextDelta>;
  streamPresentationFrame: number | undefined;
  streamPresentationFallbackTimer: number | undefined;
  /** Set while a queued follow-up is sent instead of the draft. */
  queuedDispatch: QueuedDispatch | null;
}

export type AgentConversationContext = AgentConversationState &
  AgentConversationOperations & {
    userInput: AgentUserInputController;
    followUps: FollowUpQueueController;
    persistenceJournal: ConversationPersistenceJournal;
    stopPersistenceWatch(): void;
    stopGeneration(): Promise<boolean>;
    history: Readonly<Ref<ConversationHistoryItem[]>>;
    canSend: ComputedRef<boolean>;
    canSendAttachments: ComputedRef<boolean>;
    canRewriteHistory: ComputedRef<boolean>;
    canStop: ComputedRef<boolean>;
    isBusy: ComputedRef<boolean>;
    hasPendingEditReview: ComputedRef<boolean>;
  };

function normalizeInitialPersistenceSnapshot(
  value: unknown
): AgentConversationPersistenceSnapshot | undefined {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    typeof value.activeSessionId !== "string" ||
    !Array.isArray(value.conversations)
  ) {
    return undefined;
  }
  const conversations = value.conversations.filter(
    (record): record is AgentConversationPersistenceRecord =>
      isRecord(record) &&
      typeof record.sessionId === "string" &&
      Array.isArray(record.messages) &&
      validDate(record.createdAt) &&
      validDate(record.updatedAt)
  );
  if (!conversations.length && value.conversations.length > 0) {
    return undefined;
  }
  const sorted = [...conversations].sort(
    (left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt)
  );
  const activeSessionId = sorted.some(
    (conversation) => conversation.sessionId === value.activeSessionId
  )
    ? value.activeSessionId
    : (sorted[0]?.sessionId ?? value.activeSessionId);
  return {
    version: 1,
    activeSessionId,
    conversations: sorted
  };
}

export function createAgentConversationState(
  options: UseAgentConversationOptions
): AgentConversationState {
  const storedEnvelope = normalizeInitialPersistenceSnapshot(
    options.initialPersistenceSnapshot
  );
  const storedActive = storedEnvelope?.conversations.find(
    (conversation) => conversation.sessionId === storedEnvelope.activeSessionId
  );
  const conversationClock = Math.max(
    Date.now(),
    ...(storedEnvelope?.conversations.map((conversation) =>
      Date.parse(conversation.updatedAt)
    ) ?? [])
  );
  const initialTimestamp = new Date(conversationClock).toISOString();
  const messageMutations = createTrackedMessages(
    (storedActive?.messages ?? options.initialMessages ?? []).map(cloneMessage)
  );
  const messages = messageMutations.messages;
  const sessionId = ref(storedActive?.sessionId ?? id("session"));
  return {
    options,
    messageMutations,
    storedEnvelope,
    messages,
    draft: ref(storedActive?.draft ?? ""),
    sessionId,
    ...useExternalAgentSelection(
      sessionId,
      options.externalAgentWorkId,
      storedEnvelope?.conversations
    ),
    approvalMode: ref<AgentApprovalMode>(
      storedActive?.approvalMode ?? "auto-approve"
    ),
    thinkingLevel: ref<ThinkingLevel>("medium"),
    agentTeamMode: ref<AgentTeamRunMode>("team"),
    webSearchEnabled: ref(false),
    temperature: ref(storedActive?.temperature ?? 0.7),
    configuredModels: shallowRef<ModelConfig[]>([]),
    defaultModelId: ref(""),
    selectedModelId: ref(""),
    runtime: shallowRef<AgentRuntimeRef | null>(null),
    conversationError: ref<string | null>(null),
    officialAgentQueueStatus: ref<OfficialAgentQueueState | null>(null),
    officialAgentErrorAction: ref<OfficialAgentErrorAction | null>(null),
    pendingUserInput: shallowRef<AgentUserInputRequestedPayload | null>(null),
    submittingUserInput: ref(false),
    storedConversations: shallowRef<AgentConversationPersistenceRecord[]>(
      (storedEnvelope?.conversations ?? []).map((conversation) => ({
        ...conversation,
        messages: conversation.messages.map(cloneMessage)
      }))
    ),
    storedConversationRecency: new Map<string, number>(),
    storedConversationSequence: 0,
    remoteHistoryItems: shallowRef<ConversationHistoryItem[]>([]),
    historyOperationPending: ref(false),
    deferredPersistenceSessions: shallowRef<ReadonlySet<string>>(new Set()),
    currentCreatedAt: ref(
      storedActive?.createdAt ??
        messages.value[0]?.createdAt ??
        initialTimestamp
    ),
    currentUpdatedAt: ref(storedActive?.updatedAt ?? initialTimestamp),
    submitting: ref(false),
    stopping: ref(false),
    activeRunId: ref<string | null>(null),
    handledEventIds: new Set<string>(),
    finishedRunIds: new Set<string>(),
    runsAwaitingTerminalEvent: new Set<string>(),
    runMessageIds: new Map<string, string>(),
    turnCheckpointByRun: new Map<string, AgentTurnCheckpoint>(),
    subagentTurnCheckpointByRun: new Map<string, SubagentTurnCheckpoint>(),
    seenTurnIds: new Set<string>(),
    seenSubagentTurnIds: new Set<string>(),
    observedRunByAttempt: new Map<number, string>(),
    nextApprovalMode: null,
    nextAgentTeamMode: null,
    nextVirtualDirectoryBookId: null,
    approvalModeByAttempt: new Map<number, AgentApprovalMode>(),
    approvalModeByRun: new Map<string, AgentApprovalMode>(),
    sessionsRequiringHistoryReplacement: new Set<string>(),
    pendingAttemptId: ref<number | null>(null),
    hasRunSettingsPreference: false,
    modelSettingsApplied: false,
    conversationClock,
    epoch: 0,
    attemptSequence: 0,
    unconfirmedUserMessageId: undefined,
    idleTimer: undefined,
    persistenceErrorReported: false,
    persistenceMutationRevision: 0,
    persistenceBatchDepth: 0,
    persistenceBatchChanged: false,
    applyingPersistenceSnapshot: false,
    persistenceNotificationsEnabled: true,
    persistenceEmitHold: 0,
    persistenceEmitPending: false,
    pendingAgentTextDelta: undefined,
    pendingToolCallStreams: [],
    pendingSubagentTextDeltas: new Map(),
    streamPresentationFrame: undefined,
    streamPresentationFallbackTimer: undefined,
    queuedDispatch: null
  };
}
