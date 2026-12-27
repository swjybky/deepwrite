import type { LibraryManagementScope } from "@deepwrite/contracts";
import type {
  ManualRevisionWorkspace,
  AcademicMutationTarget,
  AgentContextCompactionLevel,
  AgentContextCompactionReason,
  AgentEvaluationSnapshot,
  AgentRuntimeRef,
  AgentToolProviderCall,
  ConversationCheckpoint,
  ConversationSyncRemote,
  AgentUsage,
  CharacterStructureMutation,
  LongCharacterFileChange,
  LongChapterBodyChange,
  LongMutationReview,
  LongWorkspaceImpactConfirmation,
  LongWorkspaceOperationBatch,
  LongWorldbuildingFileChange,
  ProposalSettlement,
  ShortWorkspaceStageId,
  SubagentDrawPhase,
  SubagentDrawRef,
  SubagentDwPreset,
  SubagentDrawSelectedBy
} from "@deepwrite/contracts";

export type AgentApprovalMode = "request-approval" | "auto-approve";

export interface AgentTextDiffLine {
  type: "context" | "addition" | "deletion";
  text: string;
  oldLineNumber?: number;
  newLineNumber?: number;
}

export interface AgentTextDiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: AgentTextDiffLine[];
}

export interface AgentEditProposal {
  baseText?: string;
  manualRevisionExperienceTarget?: {
    workspace: ManualRevisionWorkspace;
    bookId: string;
    sourceRecordIds: string[];
    baseUpdatedAt?: string;
  };
  id: string;
  /**
   * Stable logical target key. A new immutable proposal generation is created
   * when the agent writes the same file while an earlier generation is being
   * applied or has already been decided.
   */
  laneId?: string;
  /** Monotonic generation within `laneId` (legacy proposals default to 1). */
  generation?: number;
  /** Frozen run policy, retained so pending proposals can recover safely. */
  approvalMode?: AgentApprovalMode;
  /** Previous immutable generation that must land before this proposal. */
  predecessorProposalId?: string;
  /** Revision of the agent overlay from which this mutation was produced. */
  sourceBaseRevision?: string;
  /** Unique token assigned when this exact generation enters the commit queue. */
  decisionToken?: string;
  runId: string;
  workspaceId: string;
  stageId:
    | ShortWorkspaceStageId
    | "manual-experience"
    | "wemedia"
    | "academic"
    | "library"
    | "long-worldbuilding"
    | "long-character"
    | "long-plot-design"
    | "long-draft";
  documentId: string;
  title: string;
  summary: string;
  status:
    "pending" | "accepting" | "accepted" | "rejected" | "conflict" | "error";
  /** Short-form/editor checksum. Long-form proposals do not use revisions. */
  baseRevision?: string;
  /** Short-form/editor checksum. Long-form proposals use generation + predecessor. */
  proposedRevision?: string;
  proposedText?: string | undefined;
  toolCallIds: string[];
  additions: number;
  deletions: number;
  hunks: AgentTextDiffHunk[];
  truncated?: boolean;
  statusMessage?: string;
  createdAt: string;
  updatedAt: string;
  /** Immutable state needed to safely restore an accepted edit. */
  discardSnapshot?: {
    beforeText?: string;
    beforeTitle?: string;
    beforeDescription?: string;
    appliedProjectRevision?: number;
    /** Long-form: Core restore point kept for an accepted destructive batch. */
    longRestorePointId?: string;
  };
  /**
   * The target changed after the agent based this edit on it (usually the
   * user editing during the run). Accepting then overwrites only the version
   * recorded here.
   */
  staleBase?: {
    detectedAt: string;
    /** Short/script/library: revision of the text the user saw. */
    currentRevision?: string;
    /** Long: disk SHA-256 per file id reported by Core. */
    currentSha256ByFileId?: Record<string, string>;
    /** How the user settled it; reported with the next turn. */
    resolution?: "kept-user" | "overwrote";
  };
  /**
   * The user's own version, edited on the card before accepting (clipped to
   * `WRITE_APPROVAL_EDITED_TEXT_MAX_LENGTH`); reported to the agent.
   */
  userEditedText?: string;
  /** The edited text was longer than `userEditedText` holds. */
  userEditedTextTruncated?: boolean;
  /** Presentation and retry state for restoring an accepted edit. */
  discardState?: {
    status: "discarding" | "discarded" | "conflict" | "error";
    message: string;
    updatedAt: string;
  };
  libraryStructureTarget?: import("@deepwrite/contracts").LibraryStructurePlan;
  libraryTarget?: {
    managementScope?: LibraryManagementScope;
    libraryTitle?: string;
    operation: "create" | "edit" | "edit-overview";
    domain: "material" | "skill";
    libraryId: string;
    stageId?: string;
    baseProjectRevision?: number;
    entryId?: string;
  };
  longWorldbuildingTarget?: {
    bookId: string;
    batch: LongWorkspaceOperationBatch;
    file: LongWorldbuildingFileChange;
    expectedImpact?: LongWorkspaceImpactConfirmation;
  };
  longCharacterTarget?: {
    bookId: string;
    batch: LongWorkspaceOperationBatch;
    files: LongCharacterFileChange[];
    expectedImpact?: LongWorkspaceImpactConfirmation;
  };
  longPlotDesignTarget?: {
    bookId: string;
    batch: LongWorkspaceOperationBatch;
    review?: LongMutationReview;
    expectedImpact?: LongWorkspaceImpactConfirmation;
  };
  longDraftTarget?: {
    bookId: string;
    batch: LongWorkspaceOperationBatch;
    file: LongChapterBodyChange;
    expectedImpact?: LongWorkspaceImpactConfirmation;
  };
  draftSectionCreationTarget?: {
    /** Older saved proposals create blank files before filling the two documents. */
    createWithContents?: true;
    sections: Array<{
      title: string;
      wordCountRequirement: string;
      provisionalSectionId: string;
      bodyContent?: string;
      characterStateContent?: string;
      /** Persisted after atomic creation so recovery can rebuild the mapping. */
      realSectionId?: string;
    }>;
    afterSectionId?: string;
    /** Project revision captured when this idempotent creation was proposed. */
    baseProjectRevision?: number;
    /** Directory revision observed after this creation was durably confirmed. */
    acceptedDirectoryRevision?: string;
  };
  draftSectionRenameTarget?: {
    change?: import("@deepwrite/contracts/renderer").DraftSectionChange;
    sectionId: string;
    previousTitle: string;
    title: string;
    /** Project revision captured when this rename was proposed. */
    baseProjectRevision?: number;
  };
  draftSectionDeletionTarget?: {
    sectionId: string;
    title: string;
    /** Project revision captured when this deletion was proposed. */
    baseProjectRevision?: number;
  };
  characterStructureTarget?: {
    mutation: CharacterStructureMutation;
    initialContent?: string;
    baseProjectRevision?: number;
  };
  plotStructureTarget?: {
    mutation:
      | {
          type: "create";
          title: string;
          description: string;
          provisionalStageId: string;
          content: string;
        }
      | {
          type: "update";
          stageId: ShortWorkspaceStageId;
          previousTitle: string;
          title: string;
          description: string;
        };
    baseProjectRevision?: number;
  };
  /** True when this file mutation targets a same-run provisional section. */
  provisionalExpertSection?: boolean;
  /** Stable item id for a same-run character create-then-write proposal. */
  provisionalCharacterItemId?: string;
  writingContextTarget?: { bookId: string };
  wemediaMutationTarget?: import("@deepwrite/contracts").WeMediaMutationTarget;
  wemediaBaseProjectRevision?: number;
  wemediaAppliedProjectRevision?: number;
  academicMutationTarget?: AcademicMutationTarget;
  academicBaseProjectRevision?: number;
}

export interface ChatToolActivity {
  id: string;
  name: string;
  status: "running" | "completed" | "error";
  summary?: string;
}

export interface ChatMessageAttachment {
  id: string;
  name: string;
  kind: "text" | "image";
  mediaType: string;
  size: number;
  truncated?: boolean;
}

export interface AgentToolTrace {
  id: string;
  streamId?: string;
  name: string;
  args: unknown;
  argumentsText?: string;
  argumentsComplete?: boolean;
  /** Some providers reuse a tool call id across model turns. */
  providerCalls?: AgentToolProviderCall[];
  status: "preparing" | "running" | "completed" | "error";
  requestedAt: string;
  completedAt?: string;
  resultSummary?: string;
  isError?: boolean;
}

/**
 * `queued` waits for dependencies or a free slot in a multi-task delegation;
 * `skipped` never started because a dependency did not complete.
 */
export type AgentSubagentRunStatus =
  "queued" | "running" | "completed" | "error" | "stopped" | "skipped";

/** Position of a child inside a multi-task `spawn_subagent` call. */
export interface AgentSubagentBatchTask {
  index: number;
  key: string;
  dependsOn: string[];
}

export function isActiveSubagentRun(
  run: Pick<AgentSubagentRun, "status">
): boolean {
  return run.status === "running" || run.status === "queued";
}

/** Identifies one task of a call, shared by all draws of a draw-mode task. */
export function subagentTaskKey(
  parentToolCallId: string,
  batchTask: Pick<AgentSubagentBatchTask, "index"> | undefined
): string {
  return batchTask
    ? `${parentToolCallId}:${batchTask.index}`
    : parentToolCallId;
}

/** Stable across the pending placeholder and the started child run. */
export function subagentRunDetailId(
  run: Pick<AgentSubagentRun, "parentToolCallId" | "batchTask" | "draw">
): string {
  const task = subagentTaskKey(run.parentToolCallId, run.batchTask);
  if (!run.draw) return task;
  return `${task}:draw:${run.draw.role === "candidate" ? run.draw.index : "evaluator"}`;
}

export interface AgentRetryMetadata {
  state: "scheduled" | "trying";
  turnId: string;
  attempt: number;
  maxAttempts: number;
  retryAt?: string;
  delayMs?: number;
  reason?: string;
}

export type AgentSubagentProcessingStep =
  | {
      id: string;
      type: "thinking";
      content: string;
      createdAt: string;
    }
  | {
      id: string;
      type: "response";
      content: string;
      createdAt: string;
    }
  | {
      id: string;
      type: "tool";
      toolCallId: string;
      createdAt: string;
    };

/**
 * Renderer-owned projection of one isolated child-agent session.
 *
 * The child output intentionally lives outside `ChatMessage.content`: the parent
 * model receives only the tool's final hand-off, while people can still inspect
 * the child run from the conversation card and from restored display history.
 */
export interface AgentSubagentRun {
  modelCalls?: Extract<
    import("@deepwrite/contracts").SubagentActivity,
    { type: "model_call" }
  >["call"][];
  parentToolCallId: string;
  subagentRunId: string;
  subagentId: string;
  name: string;
  task: string;
  status: AgentSubagentRunStatus;
  runtime: AgentRuntimeRef;
  thinking?: string;
  output?: string;
  toolCalls: AgentToolTrace[];
  processingSteps: AgentSubagentProcessingStep[];
  startedAt: string;
  completedAt?: string;
  summary?: string;
  errorMessage?: string;
  usage?: AgentUsage;
  retry?: AgentRetryMetadata;
  batchTask?: AgentSubagentBatchTask;
  /** Candidate or evaluator of a draw-mode task. */
  draw?: SubagentDrawRef;
  /** Set on a queued card whose member runs in draw mode. */
  drawCount?: number;
  dwPreset?: SubagentDwPreset;
}

/** Whole-task state of a draw-mode task, keyed like `subagentTaskKey`. */
export interface AgentSubagentDraw {
  key: string;
  parentToolCallId: string;
  batchTask?: AgentSubagentBatchTask;
  subagentId: string;
  name: string;
  count: number;
  phase: SubagentDrawPhase;
  selectedBy?: SubagentDrawSelectedBy;
  selectedIndex?: number;
  selectedSubagentRunId?: string;
  reason?: string;
  note?: string;
  updatedAt: string;
}

export type AgentProcessingStep =
  | {
      id: string;
      type: "thinking";
      content: string;
      createdAt: string;
    }
  | {
      id: string;
      type: "response";
      content: string;
      createdAt: string;
    }
  | {
      id: string;
      type: "tool";
      toolCallId: string;
      createdAt: string;
    }
  | {
      id: string;
      type: "compaction";
      compactionId: string;
      createdAt: string;
    }
  | {
      id: string;
      /** A message the user sent while the run worked, injected mid-run. */
      type: "user_note";
      noteId: string;
      content: string;
      attachments?: ChatMessageAttachment[];
      createdAt: string;
    };

/** One context compaction observed during an assistant run. */
export interface ChatContextCompaction {
  id: string;
  status: "running" | "completed" | "failed";
  reason: AgentContextCompactionReason;
  level?: AgentContextCompactionLevel;
  tokensBefore?: number;
  tokensAfter?: number;
  /** The summary that replaced older turns; restores the conversation later. */
  checkpoint?: ConversationCheckpoint;
  errorMessage?: string;
  createdAt: string;
  completedAt?: string;
}

export type RecordedProposalOutcome = ProposalSettlement & {
  proposalId: string;
  settledAt: string;
};

export interface GraphApproval {
  toolCallId: string;
  details: import("@deepwrite/contracts/renderer").WorkGraphToolDetails;
  graphId?: string;
  state: "waiting" | "saved" | "rejected" | "conflict";
}
export interface ChatMessage {
  graphApprovals?: GraphApproval[];
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  attachments?: ChatMessageAttachment[];
  runId?: string;
  thinking?: string;
  toolCalls?: AgentToolTrace[];
  processingSteps?: AgentProcessingStep[];
  processingStartedAt?: string;
  processingCompletedAt?: string;
  /** True while an external agent (such as Antigravity) is still establishing its session before the model turn begins. */
  connecting?: boolean;
  /** Timestamp when the model turn itself began (after session connection), used for model queue wait detection. */
  modelTurnStartedAt?: string;
  activityOnly?: boolean;
  status?: "streaming" | "completed" | "stopped" | "error";
  errorMessage?: string;
  runtime?: AgentRuntimeRef;
  usage?: AgentUsage;
  /** Latest context measurement in event order, including compaction. */
  contextTokens?: number;
  /** Context window the provider reported with `contextTokens`, if any. */
  contextWindow?: number;
  tools?: ChatToolActivity[];
  subagentRuns?: AgentSubagentRun[];
  subagentDraws?: AgentSubagentDraw[];
  editProposals?: AgentEditProposal[];
  proposalOutcomes?: RecordedProposalOutcome[];
  retry?: AgentRetryMetadata;
  contextCompactions?: ChatContextCompaction[];
  /** Present only for runs captured in the opt-in evaluation mode. */
  evaluationSnapshot?: AgentEvaluationSnapshot;
  /** Received through device sync from another device; read-only here. */
  remote?: ConversationSyncRemote;
}

export interface ConversationHistoryItem {
  sessionId: string;
  title: string;
  preview: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  turnCount: number;
  current: boolean;
}

export interface ConversationMessageRewriteRequest {
  messageId: string;
  content: string;
}

export interface ComposerReferenceOption {
  isBuiltin?: boolean;
  pinned?: boolean;
  groupKey?: string;
  groupLabel?: string;
  searchAliases?: readonly string[];
  builtinSkillId?: import("@deepwrite/contracts/renderer").WorkGraphBuiltinSkillId;
  id: string;
  label: string;
  detail: string;
  /** Only # references belong to a team. */
  teamName?: string;
}

export interface EditorTextReference {
  id: string;
  source?: "editor" | "conversation";
  conversationMessageId?: string;
  resourceId: string;
  documentId: string;
  documentTitle: string;
  documentPath: string[];
  text: string;
  start: number;
  end: number;
  startLine: number;
  endLine: number;
  label: string;
}

export interface EditorTextReferenceNavigation {
  requestId: number;
  reference: EditorTextReference;
}
