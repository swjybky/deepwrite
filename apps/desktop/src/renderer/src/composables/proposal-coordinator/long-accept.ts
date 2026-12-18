import { nextTick, type Ref } from "vue";
import {
  LongWorkspaceOperationBatchSchema,
  type LongBookSummary,
  type LongWorkspaceImpactConfirmation,
  type LongWorkspaceOperationBatch
} from "@deepwrite/contracts";
import { longWorkspaceOperationsRequireImpactConfirmation } from "@deepwrite/contracts/renderer";
import { createScopedTranslator } from "../../i18n";
import { formatError } from "../../i18n/errors";
import type { AgentEditProposal } from "../../types/conversation";
import {
  replaceLongBookSummary,
  resolveLongWorkspaceApi,
  type LongWorkspaceRendererApi
} from "../../types/longWorkspace";
import type { AgentConversationController } from "../useAgentConversation";
import {
  holdLongProposalForManualReview,
  isLongImpactMismatch,
  moveLongProposalToManualReview,
  previewLongProposalImpact
} from "./long-impact-approval";
import { longRestorePatch } from "./long-restore";
import {
  holdStaleLongProposal,
  isLongDocumentChanged,
  withConfirmedDocumentHashes
} from "./long-stale-base";
import { refreshSavedLongProposal } from "./refresh-saved-long-proposal";
import { notifyWritingContextUpdated } from "../writingContextSync";
import { resolvedStaleBase } from "./stale-base";
import type {
  AgentEditReviewRequest,
  ProposalCoordinatorNotifications
} from "./types";
import { conversationVersionOrigin } from "./version-origin";

const t = createScopedTranslator("workspace");

export interface LongProposalAcceptDeps {
  acceptingAgentEditWorkspaceIds: Ref<Set<string>>;
  setAgentEditWorkspaceAccepting(workspaceId: string, accepting: boolean): void;
  activeLongBookId: Ref<string | null>;
  longBooks: Ref<readonly LongBookSummary[]>;
  saveActiveLongEditorChanges(): Promise<boolean>;
  refreshLongProposalWorkspace(bookId: string): Promise<boolean>;
  removeQueuedAgentEdit(
    conversation: AgentConversationController,
    runId: string,
    proposalId: string
  ): void;
  uiMessage: ProposalCoordinatorNotifications;
}

export interface LongProposalAcceptTargetBase {
  bookId: string;
  batch: LongWorkspaceOperationBatch;
  expectedImpact?: LongWorkspaceImpactConfirmation;
}

export type LongAcceptPrepareResult =
  | { kind: "ready"; batch: LongWorkspaceOperationBatch }
  | { kind: "conflict"; message: string };

export interface LongProposalAcceptSpec<
  TTarget extends LongProposalAcceptTargetBase
> {
  target: TTarget | undefined;
  unavailableMessage: string;
  busyMessage: string;
  acceptingMessage: string;
  unsavedChangesMessage: string;
  impactLabel: string;
  holdStatusMessage: string;
  holdNotificationMessage: string;
  impactChangedNotificationMessage: string;
  fallbackErrorMessage: string;
  refreshFailedMessage: (errorMessage: string) => string;
  awaitRefreshOnApply: boolean;
  successToastMessage: string;
  acceptedStatusMessage: (refreshed: boolean) => string;
  patchTarget: (
    batch: LongWorkspaceOperationBatch,
    expectedImpact: LongWorkspaceImpactConfirmation
  ) => Partial<AgentEditProposal>;
  prepareBatch?: (
    api: LongWorkspaceRendererApi,
    target: TTarget
  ) => Promise<LongAcceptPrepareResult>;
}

/**
 * Shared transaction runner for long-form workspace proposal accepts:
 * locks the workspace, saves unsaved editor edits, resolves/previews impact,
 * applies the operation batch, and handles stale-base or impact-mismatch retries.
 */
export async function runLongProposalAccept<
  TTarget extends LongProposalAcceptTargetBase
>(
  deps: LongProposalAcceptDeps,
  conversation: AgentConversationController,
  request: Pick<AgentEditReviewRequest, "runId" | "proposalId" | "decision">,
  proposal: AgentEditProposal,
  automatic: boolean,
  spec: LongProposalAcceptSpec<TTarget>
): Promise<void> {
  const longApi = resolveLongWorkspaceApi();
  if (!spec.target || !longApi) {
    conversation.updateEditProposal(request.runId, request.proposalId, {
      status: "error",
      statusMessage: spec.unavailableMessage
    });
    deps.uiMessage.error(spec.unavailableMessage);
    return;
  }
  if (deps.acceptingAgentEditWorkspaceIds.value.has(proposal.workspaceId)) {
    conversation.updateEditProposal(request.runId, request.proposalId, {
      status: automatic ? "error" : "pending",
      statusMessage: spec.busyMessage
    });
    deps.uiMessage.info(spec.busyMessage);
    return;
  }

  const target = spec.target;
  conversation.updateEditProposal(request.runId, request.proposalId, {
    status: "accepting",
    statusMessage: spec.acceptingMessage
  });
  deps.setAgentEditWorkspaceAccepting(proposal.workspaceId, true);
  let applied = false;
  let attemptedBatch: LongWorkspaceOperationBatch | undefined;
  try {
    if (deps.activeLongBookId.value === target.bookId) {
      await nextTick();
      if (!(await deps.saveActiveLongEditorChanges())) {
        throw new Error(spec.unsavedChangesMessage);
      }
    }
    let batch: LongWorkspaceOperationBatch;
    if (spec.prepareBatch) {
      const prepared = await spec.prepareBatch(longApi, target);
      if (prepared.kind === "conflict") {
        conversation.updateEditProposal(request.runId, request.proposalId, {
          status: "conflict",
          statusMessage: prepared.message
        });
        deps.uiMessage.warning(prepared.message);
        return;
      }
      batch = prepared.batch;
    } else {
      batch = LongWorkspaceOperationBatchSchema.parse(target.batch);
    }

    attemptedBatch = batch;
    let expectedImpact = target.expectedImpact;
    if (!expectedImpact) {
      expectedImpact = await previewLongProposalImpact(
        longApi,
        target.bookId,
        batch,
        spec.impactLabel
      );
    }
    if (
      holdLongProposalForManualReview({
        automatic,
        hadExpectedImpact: Boolean(target.expectedImpact),
        requiresConfirmation: longWorkspaceOperationsRequireImpactConfirmation(
          batch.operations,
          expectedImpact
        ),
        conversation,
        runId: request.runId,
        proposalId: request.proposalId,
        patch: spec.patchTarget(batch, expectedImpact),
        statusMessage: spec.holdStatusMessage,
        notificationMessage: spec.holdNotificationMessage,
        removeQueued: deps.removeQueuedAgentEdit,
        notify: deps.uiMessage.info
      })
    ) {
      return;
    }

    const result = await longApi.applyOperations({
      versionOrigin: conversationVersionOrigin(
        conversation,
        proposal.runId,
        proposal.summary
      ),
      bookId: target.bookId,
      captureRestorePoint: true,
      batch: LongWorkspaceOperationBatchSchema.parse({
        ...withConfirmedDocumentHashes(batch, proposal),
        expectedImpact
      })
    });
    applied = true;
    const agentsMdUpdate = [...batch.operations]
      .reverse()
      .find((operation) => operation.type === "update_agents_md");
    if (agentsMdUpdate) {
      notifyWritingContextUpdated(target.bookId, agentsMdUpdate.content);
    }
    deps.longBooks.value = replaceLongBookSummary(
      deps.longBooks.value,
      result.summary
    );
    const refreshed = spec.awaitRefreshOnApply
      ? await deps.refreshLongProposalWorkspace(target.bookId)
      : true;
    conversation.updateEditProposal(request.runId, request.proposalId, {
      status: "accepted",
      proposedText: undefined,
      ...resolvedStaleBase(proposal, "overwrote"),
      ...longRestorePatch(result),
      statusMessage: spec.acceptedStatusMessage(refreshed)
    });
    if (!spec.awaitRefreshOnApply) {
      void refreshSavedLongProposal({
        refresh: () => deps.refreshLongProposalWorkspace(target.bookId),
        warn: deps.uiMessage.warning
      });
    }
    if (!automatic) {
      deps.uiMessage.success(spec.successToastMessage);
    }
  } catch (error: unknown) {
    if (!applied && isLongDocumentChanged(error)) {
      holdStaleLongProposal({
        conversation,
        runId: request.runId,
        proposal,
        error,
        removeQueued: deps.removeQueuedAgentEdit,
        warn: deps.uiMessage.warning
      });
      return;
    }
    let currentError = error;
    if (
      !applied &&
      target.expectedImpact &&
      attemptedBatch &&
      isLongImpactMismatch(error)
    ) {
      try {
        const expectedImpact = await previewLongProposalImpact(
          longApi,
          target.bookId,
          attemptedBatch,
          spec.impactLabel
        );
        moveLongProposalToManualReview({
          conversation,
          runId: request.runId,
          proposalId: request.proposalId,
          patch: spec.patchTarget(attemptedBatch, expectedImpact),
          statusMessage: t(
            "proposalCoordinator.relatedImpactsChangedAndHaveBeenUpdatedBelowReview"
          ),
          notificationMessage: spec.impactChangedNotificationMessage,
          removeQueued: deps.removeQueuedAgentEdit,
          notify: deps.uiMessage.warning
        });
        return;
      } catch (previewError: unknown) {
        currentError = previewError;
      }
    }
    const message = formatError(currentError, spec.fallbackErrorMessage);
    const finalMessage = applied ? spec.refreshFailedMessage(message) : message;
    conversation.updateEditProposal(request.runId, request.proposalId, {
      status: applied ? "accepted" : "error",
      statusMessage: finalMessage
    });
    if (applied) {
      deps.uiMessage.warning(finalMessage);
    } else {
      deps.uiMessage.error(message);
    }
  } finally {
    deps.setAgentEditWorkspaceAccepting(proposal.workspaceId, false);
  }
}
