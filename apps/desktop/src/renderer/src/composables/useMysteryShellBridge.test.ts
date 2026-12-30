import {
  createEnvelope,
  type AgentUserInputRequestedPayload,
  type MysteryMutationProposalEventEnvelope
} from "@deepwrite/contracts";
import { createPinia, setActivePinia } from "pinia";
import { effectScope, nextTick, ref, shallowRef } from "vue";
import { expect, it, vi } from "vitest";
import { useMysteryWorkspaceStore } from "../stores/mysteryWorkspaceStore";
import { createWriteApprovalWatcher } from "./agent-conversation/write-approval";
import type { AgentUserInputController } from "./agent-conversation/user-input";
import type { AgentApprovalMode } from "../types/conversation";
import type { AgentConversationController } from "./useAgentConversation";
import { useMysteryShellBridge } from "./useMysteryShellBridge";

it.each(["reject", "switch to automatic"] as const)(
  "keeps a mystery run paused for its own proposal until the user acts: %s",
  async (action) => {
    setActivePinia(createPinia());
    vi.useFakeTimers();
    const runtime = {
      mode: "local-faux",
      provider: "example",
      model: "fixture"
    } as const;
    const event = createEnvelope(
      "mystery.mutation_proposal",
      {
        bookId: "mystery_fixture",
        runId: "run-fixture",
        sessionId: "session-fixture",
        agentId: "mystery",
        toolCallId: "edit-fixture",
        summary: "更新角色名称",
        batch: {
          operations: [
            { type: "role.updateMeta", roleId: "role_1", title: "新角色" }
          ],
          documentWrites: []
        },
        fileChanges: [],
        structureChanges: [],
        runtime
      },
      { id: "mystery-proposal-fixture" }
    ) as MysteryMutationProposalEventEnvelope;
    const { bookId, sessionId, runId, toolCallId } = event.payload;
    const approvalModeForRun = vi.fn(() => "request-approval");
    const origin = {
      approvalModeForRun
    } as unknown as AgentConversationController;
    const selected = {
      approvalMode: ref("auto-approve")
    } as unknown as AgentConversationController;
    const applyOperations = vi.fn(async () => {
      throw new Error("disk full");
    });
    vi.stubGlobal("window", { deepwrite: { mystery: { applyOperations } } });
    const scope = effectScope();
    const bridge = scope.run(() =>
      useMysteryShellBridge({
        createBookDialogOpen: ref(false),
        selectedResourceId: ref(""),
        showConversation: vi.fn(),
        fallbackResourceId: () => "",
        conversationForKey: () => selected,
        findConversation: (key) =>
          key === `mystery:${bookId}:chat` ? origin : undefined,
        loadLongBooks: async () => undefined,
        notifications: { error: vi.fn() }
      })
    )!;
    const pending = shallowRef<AgentUserInputRequestedPayload>({
      sessionId,
      runId,
      requestId: "approval-fixture",
      toolCallId,
      source: "write_approval",
      questions: [{ id: "write_approval", question: "等待审批" }],
      writeApproval: { toolCallIds: [toolCallId] },
      runtime
    });
    const submit = vi.fn(async () => true);
    const approvalMode = ref<AgentApprovalMode>("request-approval");
    const watcher = createWriteApprovalWatcher({
      approvalMode,
      messages: ref([]),
      userInput: {
        request: pending,
        submit
      } as unknown as AgentUserInputController
    });
    try {
      const store = useMysteryWorkspaceStore();
      store.activeBookId = "mystery_other_book";
      await bridge.handleMysteryProposalEvent(event);
      await nextTick();
      await vi.advanceTimersByTimeAsync(5_001);
      expect(approvalModeForRun).toHaveBeenCalledWith(sessionId, runId);
      expect(applyOperations).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
      const proposal = store.proposalsByBookId[bookId]?.[0];
      expect(proposal?.status).toBe("pending");

      if (action === "reject") store.rejectProposal(bookId, proposal!.id);
      else {
        approvalMode.value = "auto-approve";
        await bridge.adoptAutomaticApproval({ sessionId, runId });
        expect(applyOperations).toHaveBeenCalledOnce();
      }
      await nextTick();
      expect(submit).toHaveBeenCalledWith(expect.any(Array), {
        items: [
          {
            title: event.payload.summary,
            toolCallIds: [toolCallId],
            status: action === "reject" ? "rejected" : "failed"
          }
        ]
      });
    } finally {
      watcher.stop();
      scope.stop();
      vi.unstubAllGlobals();
      vi.useRealTimers();
      setActivePinia(undefined);
    }
  }
);

it("isolates activeConversation scopes per mystery book id", () => {
  setActivePinia(createPinia());
  const calls: Array<{ key: string; scope: string }> = [];
  const scope = effectScope();
  try {
    const bridge = scope.run(() =>
      useMysteryShellBridge({
        createBookDialogOpen: ref(false),
        selectedResourceId: ref(""),
        showConversation: vi.fn(),
        fallbackResourceId: () => "",
        conversationForKey: (key, conversationScope) => {
          calls.push({ key, scope: conversationScope });
          return {
            key,
            scope: conversationScope
          } as unknown as AgentConversationController;
        },
        findConversation: () => undefined,
        loadLongBooks: async () => undefined,
        notifications: { error: vi.fn() }
      })
    )!;
    const store = useMysteryWorkspaceStore();
    store.activeBookId = "mys_book_a";
    expect(bridge.activeConversation.value).toBeTruthy();
    store.activeBookId = "mys_book_b";
    expect(bridge.activeConversation.value).toBeTruthy();
    expect(calls).toEqual([
      { key: "mystery:mys_book_a:chat", scope: "mystery:mys_book_a" },
      { key: "mystery:mys_book_b:chat", scope: "mystery:mys_book_b" }
    ]);
  } finally {
    scope.stop();
    setActivePinia(undefined);
  }
});
