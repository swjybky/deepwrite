import type { useExternalAgentSelection } from "./external-agent-selection";
import type { FollowUpQueueController } from "./follow-up-queue";
import type { WriteApprovalItem } from "./write-approval";
import type { ConversationPersistenceChanges } from "./persistence-changes";
import { type Ref } from "vue";
import type {
  AgentRuntimeRef,
  AgentUserInputAnswer,
  AgentUserInputRequestedPayload,
  AgentTeamRunMode,
  ExternalAgentSelection,
  ExtrasChatTask,
  DeepWriteApi,
  LongWorkspaceRuntimeContext,
  ModelConfig,
  ModelSettings,
  MysteryWorkspaceRuntimeContext,
  ProposalSettlement,
  SystemEventEnvelope,
  ThinkingLevel,
  UserPromptAttachment,
  WorkspaceRuntimeContext
} from "@deepwrite/contracts";
import type {
  AgentApprovalMode,
  AgentEditProposal,
  AgentSubagentRun,
  ChatMessage,
  ConversationHistoryItem,
  ConversationMessageRewriteRequest
} from "../../types/conversation";
import type { WorkspaceDocument } from "../../types/workspace";
export interface ConversationStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}
export interface UseAgentConversationOptions {
  api: () => DeepWriteApi | undefined;
  externalAgentWorkId?: string;
  experimentalAntigravityEnabled?: () => boolean;
  contextCompactionBudgetTokens?: () => number;
  initialMessages?: ChatMessage[];
  idleTimeoutMs?: number;
  initialPersistenceSnapshot?: unknown;
  onPersistenceSnapshot?: (
    snapshot: AgentConversationPersistenceSnapshot
  ) => void | Promise<void>;
  /**
   * Hot-path notification for stores that defer snapshot capture until their
   * own debounce expires. When supplied, this takes precedence over the
   * eager snapshot callback above.
   */
  onPersistenceChange?: () => void | Promise<void>;
  flushPersistence?: (options?: {
    allowDeferred?: boolean;
    until?: () => boolean;
  }) => Promise<void>;
  loadHistoryRecord?: (
    sessionId: string
  ) => Promise<AgentConversationPersistenceRecord>;
  historyManagement?: {
    delete(sessionId: string): Promise<void>;
    restore(sessionId: string): Promise<AgentConversationPersistenceRecord>;
    listDeleted(): Promise<ConversationHistoryItem[]>;
  };
  onPersistenceRemove?: () => void | Promise<void>;
  /** @deprecated Persistence is now coordinated through structured snapshots. */
  persistenceKey?: string;
  /** @deprecated Persistence is now coordinated through structured snapshots. */
  storage?: ConversationStorage;
  onPersistenceError?: () => void;
  onContextWarning?: (message: string) => void;
  onRunFinished?: (runId: string) => void;
  onRecoverAutomaticEdits?: () => void | Promise<void>;
}
export interface OfficialAgentQueueState {
  runId: string;
  hostId?: string | undefined;
  hostName?: string | undefined;
  position: number;
  queueLength: number;
  maxConcurrentRuns?: number | undefined;
  activeRuns?: number | undefined;
  estimatedWaitSeconds?: number | undefined;
  queueTimeoutSeconds?: number | undefined;
  queuedAt: string;
}

export type OfficialAgentErrorAction =
  "transfer" | "projects" | "agent_settings";

export interface AgentRunSettings {
  selectedModelId: string;
  thinkingLevel: ThinkingLevel;
  temperature: number;
  approvalMode: AgentApprovalMode;
  agentTeamMode?: AgentTeamRunMode;
  webSearchEnabled?: boolean;
}
export interface AgentConversationPersistenceRecord {
  sessionId: string;
  messages: ChatMessage[];
  draft: string;
  approvalMode: AgentApprovalMode;
  createdAt: string;
  updatedAt: string;
  temperature: number;
  /**
   * Authoritative execution-channel selection for this session (SSOT).
   * `undefined` or `null` means the base model channel.
   */
  externalAgent?: ExternalAgentSelection | null | undefined;
}
export interface AgentConversationPersistenceSnapshot {
  version: 1;
  activeSessionId: string;
  conversations: AgentConversationPersistenceRecord[];
}
export interface AgentConversationHistorySnapshot {
  activeSessionId: string;
  items: ConversationHistoryItem[];
  active?: AgentConversationPersistenceRecord;
}
export interface AgentTurnCheckpoint {
  turnId: string;
  messageId: string;
  attempt: number;
  maxAttempts: number;
  attemptStartedAt: string;
  message: ChatMessage | null;
}
export interface SubagentTurnCheckpoint {
  turnId: string;
  attempt: number;
  maxAttempts: number;
  attemptStartedAt: string;
  run: AgentSubagentRun;
}
export type SubagentEventEnvelope = Extract<
  SystemEventEnvelope,
  {
    type: "subagent.started" | "subagent.activity" | "subagent.completed";
  }
>;
export type SubagentEventPayload = SubagentEventEnvelope["payload"];
export type SubagentPlannedEventEnvelope = Extract<
  SystemEventEnvelope,
  { type: "subagent.planned" }
>;
export type SubagentDrawUpdatedEventEnvelope = Extract<
  SystemEventEnvelope,
  { type: "subagent.draw_updated" }
>;
export type SubagentActivityEventEnvelope = Extract<
  SubagentEventEnvelope,
  {
    type: "subagent.activity";
  }
>;
export type AgentTextDeltaEventEnvelope = Extract<
  SystemEventEnvelope,
  {
    type: "agent.message_delta" | "agent.thinking_delta";
  }
>;
export type ToolCallStreamEventEnvelope = Extract<
  SystemEventEnvelope,
  {
    type: "tool.call_stream";
  }
>;
export interface PendingAgentTextDelta {
  type: AgentTextDeltaEventEnvelope["type"];
  runId: string;
  messageId: string;
  runtime: AgentRuntimeRef;
  eventId: string;
  createdAt: string;
  chunks: string[];
}
export interface PendingToolCallStream {
  runId: string;
  streamId: string;
  toolCallId?: string;
  toolName?: string;
  phase: "start" | "delta" | "end";
  args?: unknown;
  runtime: AgentRuntimeRef;
  eventId: string;
  createdAt: string;
  chunks: string[];
}
/** Thinking or handoff text of one child, held until the next frame. */
export interface PendingSubagentTextDelta {
  run: AgentSubagentRun;
  type: "thinking_delta" | "message_delta";
  eventId: string;
  createdAt: string;
  chunks: string[];
}
export interface AgentConversationController extends Pick<
  ReturnType<typeof useExternalAgentSelection>,
  "externalAgent" | "selectExternalAgent"
> {
  /** Called once history is known; does nothing for a work that has any. */
  startOnDefaultExternalAgent(selection: ExternalAgentSelection | null): void;
  activeRunId: Readonly<Ref<string | null>>;
  messages: Ref<ChatMessage[]>;
  draft: Ref<string>;
  sessionId: Ref<string>;
  approvalMode: Ref<AgentApprovalMode>;
  agentTeamMode: Ref<AgentTeamRunMode>;
  thinkingLevel: Ref<ThinkingLevel>;
  temperature: Ref<number>;
  webSearchEnabled: Ref<boolean>;
  configuredModels: Ref<ModelConfig[]>;
  selectedModelId: Ref<string>;
  runtime: Ref<AgentRuntimeRef | null>;
  conversationError: Ref<string | null>;
  officialAgentQueueStatus: Ref<OfficialAgentQueueState | null>;
  officialAgentErrorAction: Ref<OfficialAgentErrorAction | null>;
  stopping: Ref<boolean>;
  pendingRemoteStopRunId: Readonly<Ref<string | null>>;
  pendingUserInput: Ref<AgentUserInputRequestedPayload | null>;
  submittingUserInput: Ref<boolean>;
  /** Proposals a paused user-review run waits for; null when not paused. */
  writeApprovalItems: Readonly<Ref<WriteApprovalItem[] | null>>;
  writeApprovalSubmitFailed: Readonly<Ref<boolean>>;
  retryWriteApproval(): void;
  history: Readonly<Ref<ConversationHistoryItem[]>>;
  isBusy: Readonly<Ref<boolean>>;
  hasPendingEditReview: Readonly<Ref<boolean>>;
  canSend: Readonly<Ref<boolean>>;
  canSendAttachments: Readonly<Ref<boolean>>;
  canRewriteHistory: Readonly<Ref<boolean>>;
  canStop: Readonly<Ref<boolean>>;
  /** Messages typed while the agent works: follow-ups and mid-run steers. */
  followUps: FollowUpQueueController;
  acceptsRunEvent(sessionId: string, runId: string): boolean;
  approvalModeForRun(
    sessionId: string,
    runId: string
  ): AgentApprovalMode | undefined;
  /** True when Core pauses this run until its proposals are settled. */
  runPausesForReview(sessionId: string, runId: string): boolean;
  /** Moves the current run's waiting cards to automatic saving. */
  adoptAutomaticApproval(): { sessionId: string; runId: string } | undefined;
  markToolConflict(runId: string, toolCallId: string, summary: string): void;
  getEditProposal(
    runId: string,
    proposalId: string
  ): AgentEditProposal | undefined;
  listEditProposals(runId: string): AgentEditProposal[];
  upsertEditProposal(
    runId: string,
    proposal: AgentEditProposal
  ): AgentEditProposal;
  updateEditProposal(
    runId: string,
    proposalId: string,
    patch: Partial<AgentEditProposal>
  ): AgentEditProposal | undefined;
  recordProposalOutcome(
    sessionId: string,
    runId: string,
    proposalId: string,
    settlement: ProposalSettlement
  ): void;
  handleEvent(event: SystemEventEnvelope): void;
  submitUserInput(answers: AgentUserInputAnswer[]): Promise<boolean>;
  sendMessage(
    activeDocument: WorkspaceDocument,
    workspaceDocuments?: WorkspaceDocument[],
    attachments?: WorkspaceContextAttachments,
    promptAttachments?: UserPromptAttachment[]
  ): Promise<void>;
  resendMessage(
    request: ConversationMessageRewriteRequest,
    activeDocument: WorkspaceDocument,
    workspaceDocuments?: WorkspaceDocument[],
    attachments?: WorkspaceContextAttachments
  ): Promise<boolean>;
  sendAssistantMessage(
    task: ExtrasChatTask,
    attachments?: UserPromptAttachment[]
  ): Promise<void>;
  sendLongMessage(
    context: LongWorkspaceRuntimeContext,
    attachments?: Pick<
      WorkspaceRuntimeContext,
      "attachedSkills" | "attachedMaterials"
    >,
    promptAttachments?: UserPromptAttachment[]
  ): Promise<void>;
  resendLongMessage(
    request: ConversationMessageRewriteRequest,
    context: LongWorkspaceRuntimeContext,
    attachments?: Pick<
      WorkspaceRuntimeContext,
      "attachedSkills" | "attachedMaterials"
    >
  ): Promise<boolean>;
  sendMysteryMessage(
    context: MysteryWorkspaceRuntimeContext,
    attachments?: Pick<
      WorkspaceRuntimeContext,
      "attachedSkills" | "attachedMaterials"
    >,
    promptAttachments?: UserPromptAttachment[]
  ): Promise<void>;
  resendMysteryMessage(
    request: ConversationMessageRewriteRequest,
    context: MysteryWorkspaceRuntimeContext,
    attachments?: Pick<
      WorkspaceRuntimeContext,
      "attachedSkills" | "attachedMaterials"
    >
  ): Promise<boolean>;
  stopGeneration(): Promise<boolean>;
  cancelPendingGeneration(): boolean;
  newConversation(): void;
  selectConversation(sessionId: string): boolean;
  openConversation(sessionId: string): Promise<boolean>;
  restorePersistenceHistory(
    snapshot: AgentConversationHistorySnapshot
  ): Promise<boolean>;
  historyManagementAvailable: boolean;
  listDeletedConversations(): Promise<ConversationHistoryItem[]>;
  deleteConversation(sessionId: string): Promise<boolean>;
  restoreConversation(sessionId: string): Promise<boolean>;
  applyModelSettings(settings: ModelSettings): void;
  applyRunSettings(settings: AgentRunSettings): void;
  selectModel(modelId: string): void;
  selectThinkingLevel(level: ThinkingLevel): void;
  selectWebSearchEnabled(enabled: boolean): void;
  selectTemperature(temperature: number): void;
  overrideNextApprovalMode(mode: AgentApprovalMode | null): void;
  overrideNextAgentTeamMode(mode: AgentTeamRunMode | null): void;
  overrideNextVirtualDirectoryBook(bookId: string | null): void;
  selectApprovalMode(mode: AgentApprovalMode): void;
  selectAgentTeamMode(mode: AgentTeamRunMode): void;
  useSuggestion(value: string): void;
  capturePersistenceSnapshot(): AgentConversationPersistenceSnapshot;
  capturePersistenceChanges(): ConversationPersistenceChanges;
  acknowledgePersistenceChanges(revision: number): void;
  initializePersistenceBaseline(): boolean;
  restorePersistenceSnapshot(snapshot: unknown): Promise<boolean>;
  /** True until the saved history of a newly opened work has been read. */
  historyHydrating: Ref<boolean>;
  holdPersistenceEmits(): void;
  releasePersistenceEmits(): void;
  dispose(options?: { clearPersistence?: boolean }): void;
}
export type WorkspaceContextAttachments = Pick<
  WorkspaceRuntimeContext,
  "attachedSkills" | "attachedMaterials" | "libraryWorkspace"
> & {
  academicBook?: import("@deepwrite/contracts").AcademicBook;
};
