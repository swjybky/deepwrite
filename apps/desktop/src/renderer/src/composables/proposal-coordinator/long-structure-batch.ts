import { nextTick } from "vue";
import { LongWorkspaceOperationBatchSchema } from "@deepwrite/contracts";
import { longWorkspaceOperationsRequireImpactConfirmation } from "@deepwrite/contracts/renderer";
import { createScopedTranslator } from "../../i18n";
import type { AgentEditProposal } from "../../types/conversation";
import {
  replaceLongBookSummary,
  resolveLongWorkspaceApi
} from "../../types/longWorkspace";
import type { LongProposalAcceptDeps } from "./long-accept";
import { previewLongProposalImpact } from "./long-impact-approval";
import type { QueuedAgentEdit } from "./types";
import { conversationVersionOrigin } from "./version-origin";

const t = createScopedTranslator("workspace");

/**
 * Structure edits share one save unless they delete something or touch text
 * that already exists: those need their own confirmation or conflict check.
 */
export function joinsLongStructureBatch(proposal: AgentEditProposal): boolean {
  const target = proposal.longPlotDesignTarget;
  return Boolean(
    target &&
    // A manual review already carries its preview; only a destructive one
    // was shown to the user as something to confirm on its own.
    !(
      target.expectedImpact &&
      longWorkspaceOperationsRequireImpactConfirmation(
        target.batch.operations,
        target.expectedImpact
      )
    ) &&
    !proposal.staleBase &&
    target.batch.documentWrites.every(({ mode }) => mode === "create") &&
    target.batch.operations.every(({ type }) =>
      /\.(?:create|update|move|reorder)$/u.test(type)
    )
  );
}

/**
 * Saves queued structure edits of one run in a single transaction with a
 * single refresh. Leaves every proposal untouched when it cannot: the queue
 * then saves them one by one, so each failure is reported on its own card.
 */
export async function acceptLongStructureBatch(
  deps: LongProposalAcceptDeps,
  group: readonly QueuedAgentEdit[]
): Promise<void> {
  const api = resolveLongWorkspaceApi();
  const items = group.flatMap((queued) => {
    const proposal = queued.conversation.getEditProposal(
      queued.runId,
      queued.proposalId
    );
    const target = proposal?.longPlotDesignTarget;
    return proposal && target ? [{ queued, proposal, target }] : [];
  });
  const first = items[0];
  if (!api || !first || items.length !== group.length) return;
  const { workspaceId } = first.proposal;
  const { bookId } = first.target;
  if (
    deps.acceptingAgentEditWorkspaceIds.value.has(workspaceId) ||
    items.some(({ target }) => target.bookId !== bookId)
  )
    return;

  deps.setAgentEditWorkspaceAccepting(workspaceId, true);
  try {
    if (deps.activeLongBookId.value === bookId) {
      await nextTick();
      if (!(await deps.saveActiveLongEditorChanges())) return;
    }
    const batch = LongWorkspaceOperationBatchSchema.parse({
      updatedAt: items.at(-1)!.target.batch.updatedAt,
      operations: items.flatMap(({ target }) => target.batch.operations),
      documentWrites: items.flatMap(({ target }) => target.batch.documentWrites)
    });
    const expectedImpact = await previewLongProposalImpact(
      api,
      bookId,
      batch,
      t("catalogWorkspace.plotDesign")
    );
    // A destructive result keeps its own confirmation and restore point.
    if (
      longWorkspaceOperationsRequireImpactConfirmation(
        batch.operations,
        expectedImpact
      )
    )
      return;
    const result = await api.applyOperations({
      bookId,
      versionOrigin: conversationVersionOrigin(
        first.queued.conversation,
        first.queued.runId,
        first.proposal.summary
      ),
      batch: { ...batch, expectedImpact }
    });
    deps.longBooks.value = replaceLongBookSummary(
      deps.longBooks.value,
      result.summary
    );
    const refreshed = await deps
      .refreshLongProposalWorkspace(bookId)
      .catch(() => false);
    for (const { queued } of items)
      queued.conversation.updateEditProposal(queued.runId, queued.proposalId, {
        status: "accepted",
        proposedText: undefined,
        statusMessage: refreshed
          ? t("proposalCoordinator.savedPlotDesign", {
              value: queued.automatic
                ? t("proposalCoordinator.automaticallyApprovedAnd")
                : t("proposalCoordinator.acceptedAnd")
            })
          : t(
              "proposalCoordinator.plotDesignSavedButTheInterfaceRefreshFailedRefresh"
            )
      });
    if (items.some(({ queued }) => !queued.automatic))
      deps.uiMessage.success(
        t("proposalCoordinator.plotDesignAcceptedAndSaved")
      );
  } catch {
    // Nothing was written: the queue retries the items one by one.
  } finally {
    deps.setAgentEditWorkspaceAccepting(workspaceId, false);
  }
}
