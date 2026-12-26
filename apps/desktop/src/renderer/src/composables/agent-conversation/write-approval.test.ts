import { parseGraphApproval, settleGraphApproval } from "./graph-approval";
import { parseStoredMessage } from "./parse-message";
import type { WorkGraphsApi } from "@deepwrite/contracts/renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref, shallowRef } from "vue";
import type {
  AgentUserInputRequestedPayload,
  AgentWriteApprovalResponse
} from "@deepwrite/contracts";
import type {
  AgentApprovalMode,
  AgentEditProposal,
  ChatMessage,
  GraphApproval
} from "../../types/conversation";
import type { AgentUserInputController } from "./user-input";
import {
  createWriteApprovalWatcher,
  registerWriteApprovalSource,
  type WriteApprovalItem
} from "./write-approval";

const request: AgentUserInputRequestedPayload = {
  sessionId: "session",
  runId: "run",
  requestId: "run:user-input:1",
  toolCallId: "call_2",
  source: "write_approval",
  questions: [{ id: "write_approval", question: "等待审批" }],
  writeApproval: { toolCallIds: ["call_1", "call_2"] },
  runtime: { mode: "local-faux", provider: "example", model: "fixture" }
};

function proposal(
  id: string,
  toolCallId: string,
  overrides: Partial<AgentEditProposal> = {}
): AgentEditProposal {
  return {
    id,
    runId: "run",
    workspaceId: "book",
    stageId: "draft",
    documentId: id,
    title: `文档${id}`,
    summary: "改写，等待用户审阅。",
    status: "pending",
    toolCallIds: [toolCallId],
    additions: 1,
    deletions: 0,
    hunks: [],
    createdAt: "2026-11-12T00:00:00.000Z",
    updatedAt: "2026-11-12T00:00:00.000Z",
    ...overrides
  };
}

function setup(
  proposals: AgentEditProposal[],
  graceMs = 5_000,
  extra: Partial<Parameters<typeof createWriteApprovalWatcher>[0]> = {}
) {
  const messages = ref<ChatMessage[]>([
    {
      id: "assistant",
      role: "assistant",
      content: "",
      status: "streaming",
      createdAt: "2026-11-12T00:00:00.000Z",
      runId: "run",
      editProposals: proposals
    } as ChatMessage
  ]);
  const pending = shallowRef<AgentUserInputRequestedPayload | null>(request);
  const submit = vi.fn(
    async (_answers: unknown, _report?: AgentWriteApprovalResponse) => {
      pending.value = null;
      return true;
    }
  );
  const userInput = {
    request: pending,
    submitting: ref(false),
    submit
  } as unknown as AgentUserInputController;
  const watcher = createWriteApprovalWatcher(
    { messages, userInput, ...extra },
    graceMs
  );
  const update = (id: string, patch: Partial<AgentEditProposal>) => {
    const message = messages.value[0]!;
    message.editProposals = message.editProposals!.map((item) =>
      item.id === id ? { ...item, ...patch } : item
    );
  };
  return { watcher, submit, update, pending, messages };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("write approval watcher", () => {
  it("reports only after every proposal of the step is settled", async () => {
    const { watcher, submit, update } = setup([
      proposal("a", "call_1"),
      proposal("b", "call_2"),
      proposal("other", "call_9")
    ]);
    expect(watcher.items.value?.map(({ key }) => key)).toEqual([
      "proposal:a",
      "proposal:b"
    ]);

    update("a", { status: "accepted", userEditedText: "我的版本" });
    await nextTick();
    expect(submit).not.toHaveBeenCalled();

    update("b", { status: "error" });
    await nextTick();
    expect(submit).not.toHaveBeenCalled();

    update("b", { status: "rejected" });
    await nextTick();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]![1]).toEqual({
      items: [
        {
          title: "文档a",
          summary: "改写",
          status: "saved",
          detail: "用户修改了你的版本后再保存，以作品中的内容为准。",
          edited: true,
          editedText: "我的版本",
          toolCallIds: ["call_1"]
        },
        {
          title: "文档b",
          summary: "改写",
          status: "rejected",
          toolCallIds: ["call_2"]
        }
      ]
    });
    watcher.stop();
  });

  it("settles an edited article once for all merged subagent calls", async () => {
    const toolCallIds = ["subrun_1:call_1", "subrun_2:call_2"];
    const { watcher, submit, pending, update } = setup([
      proposal("body", toolCallIds[0]!, { stageId: "wemedia", toolCallIds }),
      proposal("another-run", toolCallIds[0]!, {
        stageId: "wemedia",
        runId: "other"
      })
    ]);
    try {
      pending.value = {
        ...request,
        requestId: "article",
        writeApproval: { toolCallIds }
      };
      await nextTick();
      expect(submit).not.toHaveBeenCalled();
      update("body", { status: "accepted", userEditedText: "edited body" });
      await nextTick();
      expect(submit).toHaveBeenCalledTimes(1);
      expect(submit.mock.calls[0]![1]?.items).toEqual([
        expect.objectContaining({
          toolCallIds,
          status: "saved",
          edited: true,
          editedText: "edited body"
        })
      ]);
    } finally {
      watcher.stop();
    }
  });

  it("treats a queue item that disappears as rejected", async () => {
    const queue = ref<WriteApprovalItem[]>([
      { key: "long:1", state: "waiting", result: { title: "剧情结构" } }
    ]);
    const unregister = registerWriteApprovalSource(() => queue.value);
    const { watcher, submit } = setup([]);
    await nextTick();
    expect(submit).not.toHaveBeenCalled();
    queue.value = [];
    await nextTick();
    expect(submit.mock.calls[0]![1]).toEqual({
      items: [{ title: "剧情结构", status: "rejected" }]
    });
    unregister();
    watcher.stop();
  });

  it("continues with an empty report when no card ever arrives", async () => {
    vi.useFakeTimers();
    const { watcher, submit } = setup([], 1_000);
    vi.advanceTimersByTime(999);
    expect(submit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(submit.mock.calls[0]![1]).toEqual({ items: [] });
    watcher.stop();
  });

  it("does not resubmit by itself after a failed report", async () => {
    const { watcher, submit, update, pending } = setup([
      proposal("a", "call_1")
    ]);
    submit.mockImplementationOnce(async () => {
      // A failed submission restores the request before it returns.
      pending.value = null;
      pending.value = request;
      return false;
    });
    update("a", { status: "accepted" });
    await nextTick();
    await nextTick();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(watcher.submitFailed.value).toBe(true);

    watcher.retry();
    await nextTick();
    expect(submit).toHaveBeenCalledTimes(2);
    watcher.stop();
  });
});

describe("switching a paused run to automatic saving", () => {
  it("shows the pause only while a change still needs the user", async () => {
    const approvalMode = ref<AgentApprovalMode>("request-approval");
    const { watcher, update, submit } = setup(
      [
        proposal("a", "call_1", { approvalMode: "auto-approve" }),
        proposal("b", "call_2", { approvalMode: "request-approval" })
      ],
      5_000,
      { approvalMode }
    );
    expect(watcher.handledAutomatically.value).toBe(false);
    approvalMode.value = "auto-approve";
    await nextTick();
    expect(watcher.handledAutomatically.value).toBe(false);
    update("b", { status: "rejected" });
    await nextTick();
    expect(watcher.handledAutomatically.value).toBe(true);
    expect(submit).not.toHaveBeenCalled();
    watcher.stop();
  });

  it("keeps handledAutomatically false for a mandatory manual source item even in auto-approve mode", async () => {
    const approvalMode = ref<AgentApprovalMode>("auto-approve");
    const unregister = registerWriteApprovalSource((pending) => {
      if (!pending.writeApproval.toolCallIds.includes("call_1")) return [];
      return [
        {
          key: "long:delete-ledger",
          state: "waiting",
          automatic: false,
          result: { title: "删除最新连续性账本记录" }
        }
      ];
    });
    try {
      const { watcher, submit } = setup([], 5_000, { approvalMode });
      await nextTick();
      expect(watcher.handledAutomatically.value).toBe(false);
      expect(submit).not.toHaveBeenCalled();
      watcher.stop();
    } finally {
      unregister();
    }
  });

  it("goes on after a failed save and a conflict with the user's text", async () => {
    const approvalMode = ref<AgentApprovalMode>("request-approval");
    const { watcher, submit } = setup(
      [
        proposal("a", "call_1", { status: "error" }),
        proposal("b", "call_2", {
          staleBase: { detectedAt: "2026-11-12T00:00:00.000Z" }
        })
      ],
      5_000,
      { approvalMode }
    );
    expect(submit).not.toHaveBeenCalled();
    approvalMode.value = "auto-approve";
    await nextTick();
    expect(submit.mock.calls[0]?.[1]?.items.map((item) => item.status)).toEqual(
      ["failed", "conflict"]
    );
    watcher.stop();
  });

  it.each(["saved", "failed"] as const)(
    "handles a waiting graph card without a click: %s",
    async (status) => {
      const approvalMode = ref<AgentApprovalMode>("request-approval");
      const saveGraph = vi.fn(async (card: GraphApproval) => {
        if (status === "failed") throw new Error("disk");
        card.state = "saved";
      });
      const { watcher, submit, messages } = setup([], 5_000, {
        approvalMode,
        saveGraph
      });
      messages.value[0]!.graphApprovals = [
        {
          toolCallId: "call_1",
          state: "waiting",
          details: { kind: "work-graph-patch-proposal", title: "Cast" }
        } as GraphApproval
      ];
      await nextTick();
      expect(saveGraph).not.toHaveBeenCalled();
      approvalMode.value = "auto-approve";
      await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
      expect(saveGraph).toHaveBeenCalledOnce();
      expect(submit.mock.calls[0]?.[1]?.items[0]?.status).toBe(status);
      watcher.stop();
    }
  );
});

describe("work graph approvals", () => {
  const details = {
    kind: "work-graph-patch-proposal",
    title: "Cast",
    graphKind: "character_relation",
    book: { projectType: "short", projectId: "book" },
    summary: "Add A",
    patch: { summary: "Add A" },
    summaryLines: [],
    diffStats: {
      addedNodes: 1,
      updatedNodes: 0,
      removedNodes: 0,
      addedEdges: 0,
      updatedEdges: 0,
      removedEdges: 0
    }
  };
  it("waits for a successful retry and persists the created id", async () => {
    const { messages, watcher, submit } = setup([]);
    try {
      const message = messages.value[0]!;
      message.graphApprovals = [
        parseGraphApproval({ toolCallId: "call_1", details })!
      ];
      const card = message.graphApprovals[0]!;
      const create = vi.fn().mockResolvedValue({ id: "graph_cast" });
      const applyPatch = vi
        .fn()
        .mockRejectedValueOnce(new Error("retry"))
        .mockResolvedValue({});
      await expect(
        settleGraphApproval(card, true, { create, applyPatch })
      ).rejects.toThrow("retry");
      await nextTick();
      expect(watcher.items.value?.[0]?.state).toBe("waiting");
      expect(submit).not.toHaveBeenCalled();
      expect(parseStoredMessage(message)?.graphApprovals?.[0]?.graphId).toBe(
        "graph_cast"
      );
      await settleGraphApproval(card, true, { create, applyPatch });
      await nextTick();
      expect(create).toHaveBeenCalledOnce();
      expect(applyPatch).toHaveBeenLastCalledWith({
        book: details.book,
        graphId: "graph_cast",
        patch: details.patch
      });
      expect(submit.mock.calls[0]?.[1]?.items[0]).toMatchObject({
        status: "saved",
        toolCallIds: ["call_1"]
      });
    } finally {
      watcher.stop();
    }
  });
  it("passes expectedUpdatedAt and marks the card as conflict when the graph changed", async () => {
    const { messages, watcher, submit } = setup([]);
    try {
      const updatedAt = "2026-04-01T00:00:00.000Z";
      const message = messages.value[0]!;
      message.graphApprovals = [
        parseGraphApproval({
          toolCallId: "call_1",
          details: {
            ...details,
            graphId: "graph_cast",
            expectedUpdatedAt: updatedAt
          }
        })!
      ];
      const card = message.graphApprovals[0]!;
      const create = vi.fn();
      const applyPatch = vi
        .fn()
        .mockRejectedValueOnce(new Error("Graph changed during extraction"));
      const outcome = await settleGraphApproval(card, true, {
        create,
        applyPatch
      });
      await nextTick();
      expect(outcome).toBe("conflict");
      expect(card.state).toBe("conflict");
      expect(create).not.toHaveBeenCalled();
      expect(applyPatch).toHaveBeenCalledWith({
        book: details.book,
        graphId: "graph_cast",
        patch: details.patch,
        expectedUpdatedAt: updatedAt
      });
      expect(parseStoredMessage(message)?.graphApprovals?.[0]?.state).toBe(
        "conflict"
      );
      expect(submit.mock.calls[0]?.[1]?.items[0]).toMatchObject({
        status: "conflict",
        toolCallIds: ["call_1"]
      });
    } finally {
      watcher.stop();
    }
  });
  it("never writes an already applied result or rejected proposal", async () => {
    const api: Pick<WorkGraphsApi, "create" | "applyPatch"> = {
      create: vi.fn(),
      applyPatch: vi.fn()
    };
    const card = parseGraphApproval({ toolCallId: "call_1", details })!;
    await settleGraphApproval(card, false, api);
    expect(card.state).toBe("rejected");
    const { patch: _patch, ...summary } = details;
    const applied = parseGraphApproval({
      toolCallId: "call_2",
      details: {
        ...summary,
        kind: "work-graph-patch-applied",
        graphId: "graph_1"
      }
    })!;
    await settleGraphApproval(applied, true, api);
    expect(applied.state).toBe("saved");
    expect(api.create).not.toHaveBeenCalled();
    expect(api.applyPatch).not.toHaveBeenCalled();
  });
});
