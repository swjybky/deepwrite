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

vi.mock("./useLocalAgentSetup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./useLocalAgentSetup")>()),
  localSelectedModel: () => ({
    id: "synthetic",
    name: "synthetic",
    thoughtLevels: []
  })
}));

it.each([
  ["codex", "local_agent.approval", "saved"],
  ["claude-code", "local_agent.approval", "rejected"],
  ["pi", "pi_agent.aborted", "saved"],
  ["pi", "pi_agent.aborted", "rejected"],
  ["antigravity", "antigravity.approval", "saved"],
  ["antigravity", "antigravity.approval", "rejected"],
  ["official-agent", "official_agent.approval", "saved"],
  ["official-agent", "official_agent.approval", "rejected"],
  ["official-agent", "official_agent.approval_unconfirmed", "rejected"]
] as const)(
  "preserves %s review after %s and reports %s in a later run",
  async (provider, code, status) => {
    const context = longConversationContext();
    const bookId = context.bookId;
    const runId = "local_review_run";
    const runtime = { provider, model: "synthetic", mode: "provider" } as const;
    const sessionApi = createDeferredApi();
    const options = {
      api: () => sessionApi.api,
      experimentalAntigravityEnabled: () => true,
      externalAgentWorkId: `long:${bookId}`
    };
    const conversation = useAgentConversation(options);
    const sessionId = conversation.sessionId.value;
    const getWorkspaceIndex = vi.fn(async () => ({
      bookId,
      workspaceIndex: { bookId, ledger: { commits: [{ id: "commit_one" }] } }
    }));
    const deleteLedgerCommit = vi.fn(async () => ({
      bookId,
      deletedCommitId: "commit_one",
      chapterCardIds: ["chapter_one"]
    }));
    const review = useLongProposalRuntimeCoordinator({
      state: {
        activeBookId: ref(bookId),
        activeBookSummary: ref(null),
        workspaceIndex: ref(null),
        proposalApprovalPending: ref(false)
      },
      api: () =>
        ({
          getWorkspaceIndex,
          deleteLedgerCommit
        }) as unknown as LongWorkspaceRendererApi,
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
      conversation.selectExternalAgent({ provider, model: runtime.model });
      conversation.draft.value = "Delete the ledger record";
      const sending = conversation.sendLongMessage(context);
      sessionApi.resolveAccepted(0, {
        runId,
        sessionId,
        acceptedAt: new Date().toISOString(),
        runtime
      });
      await sending;
      const eventContext = { runId, sessionId, resourceId: bookId };
      const proposal = SystemEventEnvelopeSchema.parse(
        createEnvelope(
          "long.ledger_commit_delete_proposal",
          {
            runId,
            sessionId,
            toolCallId: "tool-delete",
            bookId,
            agentId: "long",
            summary: "Delete chapter one ledger",
            runtime,
            commitId: "commit_one",
            chapterCardIds: ["chapter_one"],
            checkpointChapterCardId: "chapter_one",
            sequence: 1
          },
          { id: "delete-proposal", context: eventContext }
        )
      );
      expect(await review.workspaceProposals.handleEvent(proposal)).toBe(true);
      conversation.handleEvent(
        SystemEventEnvelopeSchema.parse(
          createEnvelope(
            "agent.user_input_requested",
            {
              runId,
              sessionId,
              requestId: "review-request",
              toolCallId: "tool-delete",
              source: "write_approval",
              questions: [{ id: "write_approval", question: "Review" }],
              writeApproval: { toolCallIds: ["tool-delete"] },
              runtime
            },
            { id: "review-requested", context: eventContext }
          )
        )
      );
      conversation.handleEvent(
        SystemEventEnvelopeSchema.parse(
          createEnvelope(
            "agent.error",
            { runId, sessionId, code, message: "Stopped for review", runtime },
            { id: "agent-stopped", context: eventContext }
          )
        )
      );
      expect(conversation.isBusy.value).toBe(false);
      expect(review.activeConversationProposalItems.value[0]).toMatchObject({
        status: "ready",
        approvalMode: "request-approval"
      });
      expect(deleteLedgerCommit).not.toHaveBeenCalled();

      if (status === "saved") {
        await review.approveProposal(proposal.id);
        expect(deleteLedgerCommit).toHaveBeenCalledOnce();
      } else {
        review.rejectProposal(proposal.id);
        expect(deleteLedgerCommit).not.toHaveBeenCalled();
      }
      const restored = useAgentConversation({
        ...options,
        initialPersistenceSnapshot: conversation.capturePersistenceSnapshot()
      });
      try {
        restored.draft.value = "Continue";
        void restored.sendLongMessage(context);
        await vi.waitFor(() => expect(sessionApi.prompts).toHaveLength(2));
        expect(sessionApi.prompts[1]?.proposalSettlements).toEqual({
          items: [{ title: "Delete chapter one ledger", status }]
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
