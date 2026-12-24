import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import type { ChatMessage } from "../../types/conversation";
import {
  ACCEPTING_STALL_MS,
  AUTO_PENDING_RETRY_MS,
  AUTO_PENDING_STALL_MS,
  countPendingEditReviews,
  createAcceptingWatchdog,
  hasOnlyRecoverableAutomaticPendingEdits
} from "./pending-review";

function messageWith(...statuses: string[]): ChatMessage {
  return {
    id: "m1",
    role: "assistant",
    status: "completed",
    editProposals: statuses.map((status, index) => ({
      id: `p${index}`,
      runId: "r1",
      status
    }))
  } as unknown as ChatMessage;
}

describe("countPendingEditReviews", () => {
  it("counts pending and accepting proposals only", () => {
    const messages = [
      messageWith("pending", "accepting", "accepted", "error", "rejected")
    ];
    expect(countPendingEditReviews(messages)).toBe(2);
    expect(countPendingEditReviews([])).toBe(0);
  });

  it("does not count a pending follower whose predecessor failed with error", () => {
    const messages = [
      {
        id: "m1",
        role: "assistant",
        status: "completed",
        editProposals: [
          { id: "p1", runId: "r1", status: "error" },
          {
            id: "p2",
            runId: "r1",
            status: "pending",
            predecessorProposalId: "p1"
          }
        ]
      } as unknown as ChatMessage
    ];
    expect(countPendingEditReviews(messages)).toBe(0);
  });
});

describe("createAcceptingWatchdog", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const messages = ref<ChatMessage[]>([messageWith("accepting")]);
    const updateEditProposal = vi.fn(
      (_run: string, id: string, patch: { status?: string }) => {
        const proposal = messages.value[0]!.editProposals!.find(
          (candidate) => candidate.id === id
        )!;
        Object.assign(proposal, patch);
        return undefined;
      }
    );
    const stop = createAcceptingWatchdog(
      { messages, updateEditProposal } as never,
      ACCEPTING_STALL_MS
    );
    return { messages, updateEditProposal, stop };
  }

  it("turns a stalled accepting proposal into a retryable error", () => {
    const { messages, updateEditProposal } = setup();
    vi.advanceTimersByTime(ACCEPTING_STALL_MS + 1);
    expect(updateEditProposal).toHaveBeenCalledWith(
      "r1",
      "p0",
      expect.objectContaining({ status: "error" })
    );
    expect(countPendingEditReviews(messages.value)).toBe(0);
  });

  it("leaves proposals that settle in time alone", async () => {
    const { messages, updateEditProposal } = setup();
    vi.advanceTimersByTime(ACCEPTING_STALL_MS - 1000);
    messages.value[0]!.editProposals![0]!.status = "accepted";
    await nextTick();
    vi.advanceTimersByTime(5000);
    expect(updateEditProposal).not.toHaveBeenCalled();
  });

  it("keeps queued accepted edits alive while earlier ones keep settling", async () => {
    const messages = ref<ChatMessage[]>([
      messageWith("accepting", "accepting", "accepting")
    ]);
    const updateEditProposal = vi.fn();
    const stop = createAcceptingWatchdog(
      { messages, updateEditProposal } as never,
      ACCEPTING_STALL_MS
    );
    for (const index of [0, 1]) {
      vi.advanceTimersByTime(ACCEPTING_STALL_MS - 1_000);
      messages.value[0]!.editProposals![index]!.status = "accepted";
      await nextTick();
    }
    vi.advanceTimersByTime(ACCEPTING_STALL_MS - 1_000);
    expect(updateEditProposal).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(updateEditProposal).toHaveBeenCalledWith(
      "r1",
      "p2",
      expect.objectContaining({ status: "error" })
    );
    stop();
  });

  it("stops timers on dispose", () => {
    const { updateEditProposal, stop } = setup();
    stop();
    vi.advanceTimersByTime(ACCEPTING_STALL_MS * 2);
    expect(updateEditProposal).not.toHaveBeenCalled();
  });

  it("retries then turns a stalled completed auto-approve pending proposal into a retryable error", () => {
    const onRecoverAutomaticEdits = vi.fn();
    const messages = ref<ChatMessage[]>([
      {
        id: "m1",
        role: "assistant",
        status: "completed",
        editProposals: [
          {
            id: "p0",
            runId: "r1",
            status: "pending",
            approvalMode: "auto-approve"
          }
        ]
      } as unknown as ChatMessage
    ]);
    const updateEditProposal = vi.fn(
      (_run: string, id: string, patch: { status?: string }) => {
        const proposal = messages.value[0]!.editProposals!.find(
          (candidate) => candidate.id === id
        )!;
        Object.assign(proposal, patch);
        return undefined;
      }
    );
    const stop = createAcceptingWatchdog(
      {
        messages,
        updateEditProposal,
        options: { onRecoverAutomaticEdits }
      } as never,
      ACCEPTING_STALL_MS
    );

    vi.advanceTimersByTime(AUTO_PENDING_RETRY_MS + 1);
    expect(onRecoverAutomaticEdits).toHaveBeenCalledTimes(1);
    expect(updateEditProposal).not.toHaveBeenCalled();

    vi.advanceTimersByTime(AUTO_PENDING_STALL_MS);
    expect(updateEditProposal).toHaveBeenCalledWith(
      "r1",
      "p0",
      expect.objectContaining({ status: "error" })
    );
    expect(countPendingEditReviews(messages.value)).toBe(0);
    stop();
  });

  it("keeps queued auto-approve edits pending while earlier ones keep settling", async () => {
    const proposals = Array.from({ length: 4 }, (_, index) => ({
      id: `p${index}`,
      runId: "r1",
      status: "pending",
      approvalMode: "auto-approve"
    }));
    const messages = ref<ChatMessage[]>([
      {
        id: "m1",
        role: "assistant",
        status: "completed",
        editProposals: proposals
      } as unknown as ChatMessage
    ]);
    const updateEditProposal = vi.fn();
    const stop = createAcceptingWatchdog(
      { messages, updateEditProposal, options: {} } as never,
      ACCEPTING_STALL_MS
    );
    for (let index = 0; index < 3; index += 1) {
      vi.advanceTimersByTime(AUTO_PENDING_STALL_MS - 1_000);
      messages.value[0]!.editProposals![index]!.status = "accepted";
      messages.value = [...messages.value];
      await nextTick();
    }
    vi.advanceTimersByTime(AUTO_PENDING_STALL_MS - 1_000);
    expect(updateEditProposal).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(updateEditProposal).toHaveBeenCalledWith(
      "r1",
      "p3",
      expect.objectContaining({ status: "error" })
    );
    stop();
  });

  it("does not expire streaming, stale-base, or manual pending proposals", () => {
    const onRecoverAutomaticEdits = vi.fn();
    const messages = ref<ChatMessage[]>([
      {
        id: "m-stream",
        role: "assistant",
        status: "streaming",
        editProposals: [
          {
            id: "p-stream",
            runId: "r1",
            status: "pending",
            approvalMode: "auto-approve"
          }
        ]
      } as unknown as ChatMessage,
      {
        id: "m-done",
        role: "assistant",
        status: "completed",
        editProposals: [
          {
            id: "p-manual",
            runId: "r2",
            status: "pending",
            approvalMode: "request-approval"
          },
          {
            id: "p-stale",
            runId: "r2",
            status: "pending",
            approvalMode: "auto-approve",
            staleBase: {
              detectedAt: "2026-01-01T00:00:00.000Z",
              currentRevision: "v1:1:0"
            }
          }
        ]
      } as unknown as ChatMessage
    ]);
    const updateEditProposal = vi.fn();
    const stop = createAcceptingWatchdog(
      {
        messages,
        updateEditProposal,
        options: { onRecoverAutomaticEdits }
      } as never,
      ACCEPTING_STALL_MS
    );

    vi.advanceTimersByTime(AUTO_PENDING_STALL_MS * 2);
    expect(onRecoverAutomaticEdits).not.toHaveBeenCalled();
    expect(updateEditProposal).not.toHaveBeenCalled();
    stop();
  });
});

describe("hasOnlyRecoverableAutomaticPendingEdits", () => {
  it("distinguishes recoverable auto-approve pending edits from manual or stale reviews", () => {
    const recoverable = {
      id: "m1",
      role: "assistant",
      status: "completed",
      editProposals: [
        {
          id: "p0",
          runId: "r1",
          status: "pending",
          approvalMode: "auto-approve"
        }
      ]
    } as unknown as ChatMessage;
    const manual = {
      id: "m2",
      role: "assistant",
      status: "completed",
      editProposals: [
        {
          id: "p1",
          runId: "r2",
          status: "pending",
          approvalMode: "request-approval"
        }
      ]
    } as unknown as ChatMessage;
    expect(hasOnlyRecoverableAutomaticPendingEdits([recoverable])).toBe(true);
    expect(hasOnlyRecoverableAutomaticPendingEdits([recoverable, manual])).toBe(
      false
    );
    expect(hasOnlyRecoverableAutomaticPendingEdits([])).toBe(false);
  });
});
