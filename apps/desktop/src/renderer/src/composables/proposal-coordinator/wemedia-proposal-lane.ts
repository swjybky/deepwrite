import {
  createShortWorkspaceContentRevision as revision,
  isBuiltinWeMediaStageId,
  type WeMediaWorkspaceMutationEventEnvelope,
  type WeMediaStageMutation
} from "@deepwrite/contracts/renderer";
import { bookDocumentId } from "../../data/catalogWorkspace";
import { createShortWorkspaceContentRevision } from "@deepwrite/contracts/renderer";
import { wm } from "../../i18n/weMedia";
import { notifyWritingContextUpdated } from "../writingContextSync";
import { formatError } from "../../i18n/errors";
import type { AgentEditProposal } from "../../types/conversation";
import { textEditDiscardSnapshot } from "../../utils/acceptedEditDiscard";
import {
  agentEditProposalGenerationId,
  latestAgentEditProposalInLane
} from "../../utils/agentEditReview";
import { buildAgentTextDiff } from "../../utils/agentTextDiff";
import type { AgentConversationController } from "../useAgentConversation";
import type { ProposalCoordinatorContext } from "../useProposalCoordinator";
import {
  resolveProposalApprovalMode,
  resolveShortProposalConversation
} from "./event-authorization";
import { conversationVersionOrigin } from "./version-origin";

class StageConflict extends Error {
  constructor() {
    super(wm("conflict"));
  }
}

export function createWeMediaProposalLane(
  context: ProposalCoordinatorContext,
  queue: (
    conversation: AgentConversationController,
    sessionId: string,
    runId: string,
    proposalId: string,
    automatic: boolean,
    scheduleImmediately: boolean
  ) => void
) {
  function stage(event: WeMediaWorkspaceMutationEventEnvelope) {
    if (!context.editor.rememberWorkspaceMutationEvent(event.id)) return;
    const conversation = resolveShortProposalConversation(context, event);
    if (!conversation) return;
    const {
      workspaceId,
      sessionId,
      runId,
      toolCallId,
      summary,
      baseProjectRevision
    } = event.payload;
    const incoming = event.payload.target;
    const approvalMode = resolveProposalApprovalMode(conversation, event);
    const documentId =
      incoming.kind === "wemedia-writing-context-mutation"
        ? `wemedia-context:${workspaceId}`
        : bookDocumentId(workspaceId, incoming.stageId);
    const laneId = "wemedia:" + documentId;
    const proposals = conversation.listEditProposals(runId);
    if (proposals.some((p) => p.toolCallIds.includes(toolCallId))) return;
    const previous = latestAgentEditProposalInLane(proposals, laneId);
    const prior = previous?.wemediaMutationTarget;
    const merge =
      previous?.status === "pending" &&
      previous.userEditedText === undefined &&
      ((prior?.kind === "wemedia-stage-mutation" &&
        !prior.meta &&
        incoming.kind === "wemedia-stage-mutation" &&
        !incoming.meta &&
        prior.text === incoming.beforeText) ||
        (prior?.kind === "wemedia-writing-context-mutation" &&
          incoming.kind === "wemedia-writing-context-mutation" &&
          prior.text === incoming.beforeText));
    const target = merge
      ? {
          ...incoming,
          beforeText: prior.beforeText,
          baseRevision: prior.baseRevision
        }
      : incoming;
    const generation = merge
      ? (previous.generation ?? 1)
      : previous
        ? (previous.generation ?? 1) + 1
        : 1;
    const id = agentEditProposalGenerationId(laneId, generation);
    const predecessor = merge ? previous.predecessorProposalId : previous?.id;
    const before =
      target.kind === "wemedia-stage-creation"
        ? ""
        : target.kind === "wemedia-stage-deletion"
          ? target.deletedText
          : target.beforeText;
    const proposedText =
      target.kind === "wemedia-stage-creation"
        ? target.content
        : target.kind === "wemedia-stage-deletion"
          ? ""
          : target.text;
    const diff = buildAgentTextDiff(before, proposedText);
    const base = merge
      ? previous.wemediaBaseProjectRevision
      : baseProjectRevision;
    conversation.upsertEditProposal(runId, {
      id,
      laneId,
      generation,
      approvalMode,
      workspaceId,
      stageId: "wemedia",
      documentId,
      runId,
      summary,
      title: target.title,
      status: "pending",
      ...(predecessor ? { predecessorProposalId: predecessor } : {}),
      baseRevision:
        target.kind === "wemedia-stage-creation"
          ? revision("")
          : target.baseRevision,
      proposedRevision: revision(proposedText),
      proposedText,
      toolCallIds: [...(merge ? previous.toolCallIds : []), toolCallId],
      additions: diff.additions,
      deletions: diff.deletions,
      hunks: diff.hunks,
      truncated: diff.truncated,
      createdAt: merge ? previous.createdAt : event.timestamp,
      updatedAt: event.timestamp,
      wemediaMutationTarget: target,
      ...(base === undefined ? {} : { wemediaBaseProjectRevision: base })
    });
    if (approvalMode === "auto-approve")
      queue(
        conversation,
        sessionId,
        runId,
        id,
        true,
        !conversation.isBusy.value
      );
  }
  async function accept(
    conversation: AgentConversationController,
    proposal: AgentEditProposal
  ) {
    const target = proposal.wemediaMutationTarget;
    if (!target) return;
    const { runId, id, workspaceId: bookId, documentId } = proposal;
    const stageId =
      target.kind === "wemedia-writing-context-mutation"
        ? "agents_md"
        : target.stageId;
    const update = (patch: Partial<AgentEditProposal>) =>
      conversation.updateEditProposal(runId, id, patch);
    const api = context.api()?.catalog;
    if (!api) {
      update({ status: "error", statusMessage: wm("failed") });
      return;
    }
    context.editor.setWorkspaceAccepting(bookId, true);
    update({ status: "accepting" });
    try {
      const book = context.catalog.catalogBook(bookId);
      if (
        book?.bookType !== "wemedia" ||
        (target.kind !== "wemedia-writing-context-mutation" &&
          context.editor.drafts.value[documentId]?.dirty)
      )
        throw new StageConflict();
      // Only advance an optimistic baseline through writes from this run.
      let base = proposal.wemediaBaseProjectRevision;
      const applied = conversation
        .listEditProposals(runId)
        .filter(
          (p) =>
            p.workspaceId === bookId &&
            p.status === "accepted" &&
            p.wemediaAppliedProjectRevision !== undefined
        )
        .sort(
          (a, b) =>
            a.wemediaAppliedProjectRevision! - b.wemediaAppliedProjectRevision!
        );
      for (const p of applied)
        if (
          p.wemediaBaseProjectRevision === base ||
          p.wemediaBaseProjectRevision === proposal.wemediaBaseProjectRevision
        )
          base = p.wemediaAppliedProjectRevision;
      // The approval report can contain only a prefix of a long user edit.
      // proposedText retains the full edited document until it is saved.
      const content =
        (proposal.userEditedTextTruncated
          ? undefined
          : proposal.userEditedText) ??
        proposal.proposedText ??
        (target.kind === "wemedia-stage-creation"
          ? target.content
          : target.kind === "wemedia-stage-mutation"
            ? target.text
            : "");
      let discardSnapshot: AgentEditProposal["discardSnapshot"];
      if (target.kind === "wemedia-writing-context-mutation") {
        const current = await api.readWritingContext({ bookId });
        const currentRevision = createShortWorkspaceContentRevision(
          current.content
        );
        if (
          !current.truncated &&
          currentRevision !== target.baseRevision &&
          current.content !== content
        ) {
          throw new StageConflict();
        }
        if (content !== current.content) {
          await api.writeWritingContext({
            bookId,
            content,
            ...(current.truncated
              ? {}
              : { expectedRevision: target.baseRevision })
          });
        }
        notifyWritingContextUpdated(bookId, content);
        discardSnapshot = textEditDiscardSnapshot(
          proposal,
          false,
          target.beforeText,
          target.title
        );
        await context.catalog.loadSnapshot();
        update({
          status: "accepted",
          proposedText: undefined,
          ...(discardSnapshot ? { discardSnapshot } : {})
        });
        return;
      }
      const mutate = async (mutation: WeMediaStageMutation) => {
        if (base === undefined) throw new StageConflict();
        const result = await api.mutateWeMediaStages({
          bookId,
          baseProjectRevision: base,
          mutation
        });
        base = result.projectRevision;
      };
      if (target.kind === "wemedia-stage-creation") {
        await mutate({
          action: "create",
          stageId,
          title: target.title,
          description: target.description,
          content
        });
      } else {
        const stage = book.stages.find((s) => s.id === stageId);
        if (!stage?.enabled) throw new StageConflict();
        if (target.kind === "wemedia-stage-deletion") {
          if (stage.builtin || isBuiltinWeMediaStageId(stageId))
            throw new StageConflict();
          const current = await api.readDocument({
            projectId: bookId,
            target: "document",
            documentId: stageId
          });
          if (
            current.revision !== target.baseRevision ||
            context.editor.drafts.value[documentId]?.dirty
          )
            throw new StageConflict();
          await mutate({ action: "delete", stageId });
        } else {
          const meta = target.meta;
          if (meta && (base === undefined || book.projectRevision !== base))
            throw new StageConflict();
          if (content !== target.beforeText) {
            const draft = context.editor.drafts.value[documentId];
            const saved = await api.saveDocument({
              bookId,
              documentId: stageId,
              content,
              baseRevision: target.baseRevision,
              versionOrigin: conversationVersionOrigin(
                conversation,
                runId,
                proposal.summary
              )
            });
            base = saved.projectRevision;
            context.catalog.applyAcceptedDocumentLocally(
              { id: documentId, title: stage.title, content },
              base,
              draft
            );
            if (!meta)
              discardSnapshot = {
                ...textEditDiscardSnapshot(
                  proposal,
                  false,
                  target.beforeText,
                  stage.title
                ),
                appliedProjectRevision: base
              };
          }
          if (meta?.title !== undefined || meta?.description !== undefined)
            await mutate({
              action: "update",
              stageId,
              title: meta.title ?? stage.title,
              description: meta.description ?? stage.description
            });
          if (meta?.move)
            await mutate({ action: "move", stageId, direction: meta.move });
        }
      }
      await context.catalog.loadSnapshot();
      update({
        status: "accepted",
        proposedText: undefined,
        ...(base === undefined ? {} : { wemediaAppliedProjectRevision: base }),
        ...(discardSnapshot ? { discardSnapshot } : {})
      });
    } catch (error) {
      const conflict =
        error instanceof StageConflict || context.catalog.isConflict(error);
      const statusMessage = formatError(
        error,
        conflict ? wm("conflict") : wm("failed")
      );
      update({ status: conflict ? "conflict" : "error", statusMessage });
      context.notifications.error(statusMessage);
    } finally {
      context.editor.setWorkspaceAccepting(bookId, false);
    }
  }
  return { stage, accept };
}
