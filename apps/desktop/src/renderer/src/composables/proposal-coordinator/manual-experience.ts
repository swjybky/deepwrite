import {
  createShortWorkspaceContentRevision as revision,
  MANUAL_REVISION_EXPERIENCE_PATH,
  type ManualRevisionExperienceProposalEventEnvelope
} from "@deepwrite/contracts/renderer";
import { createScopedTranslator } from "../../i18n";
import { getErrorCode } from "../../i18n/errors";
import type { AgentEditProposal } from "../../types/conversation";
import { buildAgentTextDiff } from "../../utils/agentTextDiff";
import { redactStorageReferences } from "../../utils/manualRevisionPrompt";
import type { AgentConversationController } from "../useAgentConversation";
import {
  resolveProposalApprovalMode,
  resolveShortProposalConversation
} from "./event-authorization";
import type { ProposalCoordinatorContext } from "./types";

const t = createScopedTranslator("components.manualRevisions");
export function stageManualExperience(
  context: ProposalCoordinatorContext,
  event: ManualRevisionExperienceProposalEventEnvelope
) {
  const conversation = resolveShortProposalConversation(context, event);
  if (!conversation) return;
  const {
    workspace,
    bookId,
    toolCallId,
    runId,
    baseUpdatedAt,
    sourceRecordIds,
    baseContent,
    proposedContent,
    title,
    summary,
    autoApprove
  } = event.payload;
  const id = "experience:" + runId + ":" + toolCallId;
  if (conversation.getEditProposal(runId, id)) return;
  const approvalMode = autoApprove
    ? "auto-approve"
    : resolveProposalApprovalMode(conversation, event);
  const baseText = redactStorageReferences(baseContent),
    proposedText = redactStorageReferences(proposedContent);
  const attachedIds =
    conversation.messages.value
      .slice()
      .reverse()
      .find((message) => message.role === "user")
      ?.attachments?.flatMap(
        (attachment) =>
          context.manualUi?.attachmentSources.get(attachment.id) ?? []
      ) ?? [];
  const proposal = conversation.upsertEditProposal(runId, {
    id,
    runId,
    approvalMode,
    workspaceId: bookId,
    stageId: "manual-experience",
    documentId: "experience:" + bookId,
    title: redactStorageReferences(title),
    summary: redactStorageReferences(summary),
    status: "pending",
    baseText,
    proposedText,
    baseRevision: revision(baseText),
    proposedRevision: revision(proposedText),
    toolCallIds: [toolCallId],
    ...buildAgentTextDiff(baseText, proposedText),
    createdAt: event.timestamp,
    updatedAt: event.timestamp,
    manualRevisionExperienceTarget: {
      workspace,
      bookId,
      sourceRecordIds: [
        ...new Set(sourceRecordIds.length ? sourceRecordIds : attachedIds)
      ],
      ...(baseUpdatedAt ? { baseUpdatedAt } : {})
    }
  });
  return { conversation, proposal };
}

export async function acceptManualExperience(
  context: ProposalCoordinatorContext,
  conversation: AgentConversationController,
  proposal: AgentEditProposal
) {
  const target = proposal.manualRevisionExperienceTarget;
  if (!target) return;
  const { bookId, workspace, sourceRecordIds, baseUpdatedAt } = target;
  const book = { bookId, workspace };
  const { runId, id, proposedText } = proposal;
  const sessionId = conversation.sessionId.value;
  const api = context.api()?.manualRevisions;
  try {
    if (!api || proposedText === undefined) throw new Error();
    // The tool records baseUpdatedAt whenever the file existed, so its
    // absence means the proposal was made against no file.
    await api.writeExperience({
      ...book,
      content: proposedText,
      expectedUpdatedAt: baseUpdatedAt ?? null
    });
  } catch (error) {
    if (getErrorCode(error) === "manual_revisions.experience_conflict") {
      conversation.updateEditProposal(runId, id, {
        status: "conflict",
        statusMessage: t("experienceChanged")
      });
      context.notifications.error(t("experienceChanged"));
      return;
    }
    conversation.updateEditProposal(runId, id, {
      status: "error",
      statusMessage: t("writeFailed")
    });
    context.notifications.error(t("writeFailed"));
    return;
  }
  const appendAnalysisLink = {
    sessionId,
    experienceFile: MANUAL_REVISION_EXPERIENCE_PATH,
    analyzedAt: new Date().toISOString()
  } as const;
  await Promise.allSettled(
    [...new Set(sourceRecordIds)].map(async (recordId) =>
      api.updateMeta({ ...book, recordId, appendAnalysisLink })
    )
  );
  conversation.updateEditProposal(runId, id, {
    status: "accepted",
    statusMessage: t("savedExperience")
  });
  await context.manualUi?.refreshBookData(book);
  context.notifications.success(t("savedExperience"));
}
