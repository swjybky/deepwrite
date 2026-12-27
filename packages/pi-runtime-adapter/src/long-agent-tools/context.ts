import type { AgentToolResult } from "@earendil-works/pi-agent-core";
import {
  LongGetWorkspaceIndexCommandEnvelopeSchema,
  LongReadAgentsMdCommandEnvelopeSchema,
  LongReadAgentsMdResultSchema,
  LongReadDocumentCommandEnvelopeSchema,
  LongReadDocumentResultSchema,
  LongWorkspaceIndexResultSchema,
  createEnvelope,
  type LongWorkspaceFileReference,
  type LongWorkspaceIndexSnapshot,
  type LongWorkspaceOperation,
  type LongWorkspaceOperationBatch
} from "@deepwrite/contracts";
import {
  preflightLongMutationProposal,
  requireAccepted,
  requireExecutor,
  textResult,
  throwIfAborted
} from "./shared";
import {
  createLongWorkspaceToolSharedState,
  type OverlayDocument,
  type ProposedContinuityCommit,
  type ProposedLedgerCommitDelete
} from "./proposal-overlay";
import { AUTO_APPROVE_PROPOSAL_SUBMITTED } from "../write-approval";
import type {
  BuildLongWorkspaceToolsInput,
  LongAgentToolDetails,
  LongQueryCommandEnvelope
} from "./index";

/** Credential registered by `read`, required before overwriting existing text. */
export interface FullyReadDocumentEntry {
  content: string;
  file: LongWorkspaceFileReference;
}

/** In-memory ranges use the same Unicode code points as Core's document pages. */
export function sliceLongContent(
  content: string,
  range: "head" | "tail",
  maximum: number
) {
  const characters = Array.from(content);
  const totalCharacters = characters.length;
  const complete = totalCharacters <= maximum;
  return {
    content: complete
      ? content
      : (range === "head"
          ? characters.slice(0, maximum)
          : characters.slice(-maximum)
        ).join(""),
    totalCharacters,
    complete
  };
}

export function longProposalResultSummary(
  input: BuildLongWorkspaceToolsInput,
  pendingSummary: string
): string {
  return input.writeApprovalMode === "auto-approve"
    ? pendingSummary
        .replace(/等待客户端审阅。$/u, AUTO_APPROVE_PROPOSAL_SUBMITTED)
        .replace(/等待客户端确认关联影响。$/u, AUTO_APPROVE_PROPOSAL_SUBMITTED)
    : pendingSummary;
}

let nextLongContextId = 0;

export function createLongToolContext(input: BuildLongWorkspaceToolsInput) {
  const contextId = ++nextLongContextId;
  const { workspace, profile } = input;
  if (
    profile.workspaceType !== "long" ||
    profile.id !== workspace.activeAgentId
  ) {
    throw new Error(
      "Long agent profile does not match the active workspace agent."
    );
  }

  const readableRoots = new Set(profile.readAccess.workspaceRoots);
  const writableRoots = new Set(profile.writeAccess.workspaceRoots);
  const capabilities = new Set(profile.writeAccess.capabilities);

  let indexPromise: Promise<LongWorkspaceIndexSnapshot> | undefined;
  let indexRevision = 0;
  let querySequence = 0;
  let indexSequence = 0;
  const retainedReads = new Map<
    string,
    { fingerprint: string; toolCallId: string }
  >();
  const fullyReadDocuments = new Map<string, FullyReadDocumentEntry>();
  /** Index-backed entities have no file, so their read credential is the body text. */
  const fullyReadRecords = new Map<string, string>();
  // Reads summarized away no longer authorize edits of existing text.
  input.onContextCompacted?.((removedToolCallIds) => {
    fullyReadDocuments.clear();
    fullyReadRecords.clear();
    if (removedToolCallIds === undefined) {
      retainedReads.clear();
      return;
    }
    const removed = new Set(removedToolCallIds);
    for (const [key, entry] of retainedReads) {
      if (!removed.has(entry.toolCallId)) continue;
      retainedReads.delete(key);
    }
  });
  const sharedState = input.sharedState ?? createLongWorkspaceToolSharedState();
  const { proposalOverlay, continuityCommits } = sharedState;

  const execute = async (
    command: LongQueryCommandEnvelope,
    signal?: AbortSignal
  ): Promise<unknown> => {
    throwIfAborted(signal);
    const result = await requireExecutor(input.executor)(command, signal);
    throwIfAborted(signal);
    return requireAccepted(result);
  };

  function raceWithAbort<T>(
    promise: Promise<T>,
    signal?: AbortSignal
  ): Promise<T> {
    throwIfAborted(signal);
    if (!signal) return promise;
    return new Promise<T>((resolve, reject) => {
      const onAbort = (): void => {
        try {
          throwIfAborted(signal);
          reject(new Error("Operation aborted."));
        } catch (error) {
          reject(error);
        }
      };
      signal.addEventListener("abort", onAbort, { once: true });
      promise.then(
        (value) => {
          signal.removeEventListener("abort", onAbort);
          resolve(value);
        },
        (error) => {
          signal.removeEventListener("abort", onAbort);
          reject(error);
        }
      );
    });
  }

  const loadIndex = async (
    signal?: AbortSignal
  ): Promise<LongWorkspaceIndexSnapshot> => {
    throwIfAborted(signal);
    if (indexRevision !== proposalOverlay.settledRevision) {
      indexRevision = proposalOverlay.settledRevision;
      indexPromise = undefined;
    }
    if (!indexPromise) {
      indexPromise = proposalOverlay
        .coalesceIndexReload(() => {
          const command = LongGetWorkspaceIndexCommandEnvelopeSchema.parse(
            createEnvelope(
              "long.getWorkspaceIndex",
              { bookId: workspace.bookId },
              {
                id: `long-query-${input.runId}-c${contextId}-index-${++indexSequence}`,
                context: {
                  sessionId: input.sessionId,
                  runId: input.runId,
                  resourceId: workspace.bookId
                }
              }
            )
          );
          return execute(command)
            .then((payload) => LongWorkspaceIndexResultSchema.parse(payload))
            .then((result) => {
              if (result.bookId !== workspace.bookId) {
                throw new Error(
                  "Core returned a workspace index for another book."
                );
              }
              return result.workspaceIndex;
            });
        })
        .catch((error) => {
          indexPromise = undefined;
          throw error;
        });
    }
    const value = await raceWithAbort(indexPromise, signal);
    throwIfAborted(signal);
    return proposalOverlay.applyToIndex(value);
  };

  const reloadIndex = async (signal?: AbortSignal) => {
    indexPromise = undefined;
    return loadIndex(signal);
  };

  const readDocumentPage = async (
    file: LongWorkspaceFileReference,
    offset: number,
    maxCharacters: number,
    signal?: AbortSignal
  ) => {
    const command = LongReadDocumentCommandEnvelopeSchema.parse(
      createEnvelope(
        "long.readDocument",
        {
          bookId: workspace.bookId,
          fileId: file.id,
          offset,
          maxCharacters
        },
        {
          id: `long-query-${input.runId}-c${contextId}-read-${++querySequence}`,
          context: {
            sessionId: input.sessionId,
            runId: input.runId,
            resourceId: workspace.bookId
          }
        }
      )
    );
    const result = LongReadDocumentResultSchema.parse(
      await execute(command, signal)
    );
    if (
      result.bookId !== workspace.bookId ||
      result.file.id !== file.id ||
      result.file.path !== file.path ||
      result.offset !== offset
    ) {
      throw new Error("Core returned a different long document.");
    }
    return result;
  };

  const readWholeDocument = async (
    file: LongWorkspaceFileReference,
    signal?: AbortSignal
  ): Promise<OverlayDocument> => {
    const pending = proposalOverlay.document(file.id);
    if (pending) return { ...pending };
    let offset = 0;
    let content = "";
    for (;;) {
      const result = await readDocumentPage(file, offset, 262_144, signal);
      content += result.content;
      if (result.nextOffset === null) {
        return { content, file: result.file };
      }
      offset = result.nextOffset;
    }
  };

  const readDocumentRange = async (
    file: LongWorkspaceFileReference,
    range: "head" | "tail",
    maximum: number,
    signal?: AbortSignal
  ): Promise<
    OverlayDocument & { complete: boolean; totalCharacters: number }
  > => {
    const pending = proposalOverlay.document(file.id);
    if (pending) {
      return {
        ...pending,
        ...sliceLongContent(pending.content, range, maximum)
      };
    }
    const first = await readDocumentPage(
      file,
      0,
      range === "head" ? maximum : 1,
      signal
    );
    let page = first;
    if (range === "tail" && first.nextOffset !== null) {
      const offset = Math.max(0, first.totalCharacters - maximum);
      page = await readDocumentPage(file, offset, maximum, signal);
      if (
        page.file.updatedAt !== first.file.updatedAt ||
        page.totalCharacters !== first.totalCharacters
      ) {
        throw new Error("文档在范围读取时已有改动，请重新读取。");
      }
    }
    // The page schema validates the returned code point count against both offsets.
    return {
      content: page.content,
      file: page.file,
      totalCharacters: page.totalCharacters,
      complete: page.offset === 0 && page.nextOffset === null
    };
  };

  const readAgentsMd = async (
    signal?: AbortSignal
  ): Promise<{ content: string; truncated: boolean }> => {
    const pending = proposalOverlay.agentsMd();
    if (pending !== undefined) {
      return { content: pending, truncated: false };
    }
    if (!input.executor && workspace.agentsMd !== undefined) {
      return { content: workspace.agentsMd, truncated: false };
    }
    const command = LongReadAgentsMdCommandEnvelopeSchema.parse(
      createEnvelope(
        "long.readAgentsMd",
        { bookId: workspace.bookId },
        {
          id: `long-query-${input.runId}-c${contextId}-agents-md-${++querySequence}`,
          context: {
            sessionId: input.sessionId,
            runId: input.runId,
            resourceId: workspace.bookId
          }
        }
      )
    );
    const result = LongReadAgentsMdResultSchema.parse(
      await execute(command, signal)
    );
    if (result.bookId !== workspace.bookId) {
      throw new Error("Core returned long AGENTS.md for another book.");
    }
    return { content: result.content, truncated: result.truncated };
  };

  const loadActiveChapterMutationContext = async (
    signal?: AbortSignal,
    chapterCardId?: string
  ): Promise<{
    index: LongWorkspaceIndexSnapshot;
    activeChapterCardId: string;
    chapter: LongWorkspaceIndexSnapshot["chapters"][number];
  }> => {
    const index = await reloadIndex(signal);
    const activeChapterCardId = chapterCardId ?? workspace.activeChapterCardId;
    if (!activeChapterCardId) {
      throw new Error("需要指定 chapter_card_id，或先选中一张待提交章卡。");
    }
    if (
      workspace.navigation.bookId !== index.bookId ||
      !continuityCommits.matchesWatermark(
        workspace.navigation.committedThroughChapterId,
        index
      )
    ) {
      throw new Error(
        "Long workspace context no longer matches the loaded workspace index."
      );
    }
    const chapter = index.chapters.find(
      (candidate) => candidate.chapterCardId === activeChapterCardId
    );
    if (!chapter) {
      throw new Error(
        "Long workspace target chapter no longer matches the loaded workspace index."
      );
    }
    if (chapter.commitId !== null) {
      const latestCommit = index.ledger.commits.at(-1);
      if (latestCommit?.id === chapter.commitId) {
        throw new Error(
          `The target long chapter is already committed (${chapter.commitId}，最新账本记录)。若仅需更新正文依据，请用 propose_continuity_commit(review_commit_id="${chapter.commitId}", ...) 复核；若需重提该批账本，请先调用 delete(id="${chapter.commitId}") 提议删除最新账本记录，待用户人工确认后再重新调用 propose_continuity_commit。`
        );
      }
      const latestHint = latestCommit
        ? `当前最新账本记录为 ${latestCommit.id}，历史账本只读且仅支持从最新记录按 LIFO 顺序逐条回退。`
        : "历史账本保持只读。";
      throw new Error(
        `The target long chapter is already committed (${chapter.commitId}，非最新账本记录)。若仅需更新正文依据，请用 propose_continuity_commit(review_commit_id="${chapter.commitId}", ...) 复核；${latestHint}`
      );
    }
    return { index, activeChapterCardId, chapter };
  };

  const formLongMutationProposal = (proposal: {
    index: LongWorkspaceIndexSnapshot;
    batch: LongWorkspaceOperationBatch;
    summary: string;
    message: string;
  }): AgentToolResult<LongAgentToolDetails> => {
    const preflightFailure = preflightLongMutationProposal(
      proposal.index,
      proposal.batch
    );
    if (preflightFailure) return preflightFailure;
    return textResult(longProposalResultSummary(input, proposal.message), {
      kind: "long-mutation-proposal",
      bookId: workspace.bookId,
      agentId: profile.id,
      batch: proposal.batch,
      summary: proposal.summary
    });
  };

  const rememberProposal = (input: {
    operations: readonly LongWorkspaceOperation[];
    changes: readonly {
      file: LongWorkspaceFileReference;
      afterText: string;
    }[];
    timestamp: string;
    fromContinuityProposal?: true;
  }): void => {
    const writes = input.changes.map<OverlayDocument>((change) => ({
      content: change.afterText,
      ...(input.fromContinuityProposal ? { fromContinuityProposal: true } : {}),
      file: {
        ...change.file,
        updatedAt: input.timestamp
      }
    }));
    proposalOverlay.remember(input.operations, writes);
    for (const write of writes) {
      fullyReadDocuments.set(write.file.id, {
        content: write.content,
        file: write.file
      });
    }
  };

  const rememberContinuityCommitProposal = (
    index: LongWorkspaceIndexSnapshot,
    proposal: ProposedContinuityCommit
  ): void => {
    continuityCommits.rememberProposal(index, proposal);
  };

  const rememberLedgerCommitDeleteProposal = (
    index: LongWorkspaceIndexSnapshot,
    proposal: ProposedLedgerCommitDelete
  ): void => {
    continuityCommits.rememberDeleteProposal(index, proposal);
  };

  return {
    contextId,
    input,
    workspace,
    profile,
    readableRoots,
    writableRoots,
    capabilities,
    fullyReadDocuments,
    fullyReadRecords,
    retainedReads,
    execute,
    loadIndex,
    reloadIndex,
    readAgentsMd,
    readWholeDocument,
    readDocumentRange,
    loadActiveChapterMutationContext,
    formLongMutationProposal,
    rememberProposal,
    rememberContinuityCommitProposal,
    rememberLedgerCommitDeleteProposal
  };
}

export type LongToolContext = ReturnType<typeof createLongToolContext>;
