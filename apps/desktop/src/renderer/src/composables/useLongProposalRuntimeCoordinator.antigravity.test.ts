import { createEnvelope } from "@deepwrite/contracts";
import { SystemEventEnvelopeSchema } from "@deepwrite/contracts/system";
import { ref } from "vue";
import { expect, it, vi } from "vitest";
import type { LongWorkspaceRendererApi } from "../types/longWorkspace";
import { longBookConversationKey } from "../utils/bookConversationKey";
import {
  createDeferredApi,
  longConversationContext,
  useAgentConversation
} from "./useAgentConversation.test-support";
import { useLongProposalRuntimeCoordinator } from "./useLongProposalRuntimeCoordinator";

it.each(["saved", "rejected"] as const)(
  "reports a %s ledger outcome after stopping and restoring the long conversation",
  async (status) => {
    const context = longConversationContext();
    const bookId = context.bookId;
    const runId = "antigravity_long_run";
    const runtime = {
      provider: "antigravity",
      model: "synthetic",
      mode: "provider"
    } as const;
    const api = createDeferredApi();
    const options = {
      api: () => api.api,
      experimentalAntigravityEnabled: () => true,
      externalAgentWorkId: `long:${bookId}`
    };
    const conversation = useAgentConversation(options);
    const sessionId = conversation.sessionId.value;
    let completeCommit!: () => void;
    const commit = new Promise<void>((resolve) => {
      completeCommit = resolve;
    });
    const commitChapter = vi.fn(() => commit);
    const review = useLongProposalRuntimeCoordinator({
      state: {
        activeBookId: ref(bookId),
        activeBookSummary: ref(null),
        workspaceIndex: ref(null),
        proposalApprovalPending: ref(false)
      },
      api: () => ({ commitChapter }) as unknown as LongWorkspaceRendererApi,
      conversations: {
        byKey: new Map([[longBookConversationKey(bookId), conversation]]),
        remove: vi.fn(),
        active: () => conversation
      },
      workspace: {
        saveActiveEditorChanges: async () => true,
        refreshActiveWorkspace: async () => true,
        refreshBookList: async () => {}
      },
      removeAgentRunPreferences: vi.fn(),
      navigateToAcceptedProposal: async () => true,
      notifications: {
        info: vi.fn(),
        error: vi.fn(),
        warning: vi.fn(),
        success: vi.fn()
      }
    });
    try {
      conversation.selectExternalAgent({
        provider: "antigravity",
        model: runtime.model
      });
      conversation.selectApprovalMode("request-approval");
      conversation.draft.value = "Propose a continuity record";
      const sending = conversation.sendLongMessage(context);
      api.resolveAccepted(0, {
        runId,
        sessionId,
        acceptedAt: new Date().toISOString(),
        runtime
      });
      await sending;
      const eventContext = { runId, sessionId, resourceId: bookId };
      const event = SystemEventEnvelopeSchema.parse(
        createEnvelope(
          "long.ledger_commit_proposal",
          {
            runId,
            sessionId,
            toolCallId: "tool-archive",
            bookId,
            agentId: "long",
            summary: "Archive chapter one",
            runtime,
            input: {
              mode: "text_files_batch",
              bookId,
              chapterCardIds: ["chapter_one"],
              checkpointChapterCardId: "chapter_one",
              commitMessage: "Archive chapter one",
              foreshadowingBeatDecisions: {}
            }
          },
          { id: "long-ledger-proposal", context: eventContext }
        )
      );
      expect(await review.workspaceProposals.handleEvent(event)).toBe(true);
      conversation.handleEvent(
        SystemEventEnvelopeSchema.parse(
          createEnvelope(
            "agent.error",
            {
              runId,
              sessionId,
              code: "pi_agent.aborted",
              message: "Stopped",
              runtime
            },
            { id: "agent-stopped", context: eventContext }
          )
        )
      );
      expect(conversation.isBusy.value).toBe(false);
      expect(review.activeConversationProposalItems.value[0]).toMatchObject({
        status: "ready",
        approvalMode: "request-approval"
      });
      expect(commitChapter).not.toHaveBeenCalled();
      const persisted = conversation.capturePersistenceChanges();
      conversation.acknowledgePersistenceChanges(persisted.revision);
      if (status === "saved") {
        const approving = review.approveProposal(event.id);
        await vi.waitFor(() => expect(commitChapter).toHaveBeenCalledOnce());
        conversation.newConversation();
        completeCommit();
        await approving;
        expect(
          conversation
            .capturePersistenceChanges()
            .conversations.find((entry) => entry.sessionId === sessionId)
            ?.operations
        ).toContainEqual(
          expect.objectContaining({
            type: "patchMessage",
            changes: expect.arrayContaining([
              expect.objectContaining({
                op: "set",
                path: ["proposalOutcomes"],
                value: [expect.objectContaining({ status: "saved" })]
              })
            ])
          })
        );
        expect(conversation.selectConversation(sessionId)).toBe(true);
      } else {
        review.rejectProposal(event.id);
        expect(commitChapter).not.toHaveBeenCalled();
      }
      const restored = useAgentConversation({
        ...options,
        initialPersistenceSnapshot: conversation.capturePersistenceSnapshot()
      });
      try {
        restored.draft.value = "Continue with the reviewed version";
        void restored.sendLongMessage(context);
        await vi.waitFor(() => expect(api.prompts).toHaveLength(2));
        expect(api.prompts[1]?.proposalSettlements).toEqual({
          items: [{ title: "Archive chapter one", status }]
        });
      } finally {
        restored.dispose();
      }
    } finally {
      review.dispose();
      conversation.dispose();
    }
  }
);
