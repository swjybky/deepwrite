import { afterEach, describe, expect, it, vi } from "vitest";
import type { LongWorkspaceOperation } from "@deepwrite/contracts";
import type { AgentEditProposal } from "../types/conversation";
import { parseStoredMessage } from "./agent-conversation/parse-message";
import { countPendingEditReviews } from "./agent-conversation/pending-review";
import { createLongProposalRecoveryFixture } from "./useProposalCoordinator.long-recovery.test-support";

const firstId = "proposal-long-delete";
const laterId = "proposal-long-delete:second";
const runId = "run-long-delete";
const chain: Partial<AgentEditProposal>[] = [
  {},
  { id: laterId, generation: 2, predecessorProposalId: firstId }
];

afterEach(() => vi.unstubAllGlobals());

function reopen(proposals: AgentEditProposal[]) {
  const message = parseStoredMessage({
    id: "assistant-failed",
    role: "assistant",
    content: "",
    createdAt: proposals[0]!.createdAt,
    status: "error",
    runId,
    editProposals: proposals
  });
  expect(message).toBeDefined();
  return message!;
}

describe("long proposal dependency recovery", () => {
  it("keeps sending unlocked after reopening a rejected generation chain", async () => {
    const fixture = createLongProposalRecoveryFixture(
      chain.map((patch) => ({ ...patch, approvalMode: "request-approval" }))
    );
    try {
      await fixture.coordinator.reviewLongAgentEdit({
        decision: "reject",
        runId,
        proposalId: firstId
      });
      const proposals = fixture.conversation.listEditProposals(runId);
      expect(proposals.map(({ status }) => status)).toEqual([
        "rejected",
        "conflict"
      ]);
      const restored = reopen(proposals);
      expect(countPendingEditReviews([restored])).toBe(0);
      expect(restored.editProposals?.[1]).toMatchObject({
        status: "conflict",
        statusMessage: proposals[1]!.statusMessage
      });
      expect(fixture.applyOperations).not.toHaveBeenCalled();
    } finally {
      await fixture.coordinator.dispose();
    }
  });

  it("settles transitive manual dependencies across lanes when the first creation is rejected", async () => {
    function step(
      id: string,
      operation: LongWorkspaceOperation,
      predecessorProposalId?: string
    ): Partial<AgentEditProposal> {
      return {
        id,
        laneId: id,
        ...(predecessorProposalId ? { predecessorProposalId } : {}),
        approvalMode: "request-approval",
        longPlotDesignTarget: {
          bookId: "longbook_delete",
          batch: {
            updatedAt: "2026-01-01T00:00:00.000Z",
            operations: [operation],
            documentWrites: []
          }
        }
      };
    }
    const fixture = createLongProposalRecoveryFixture([
      step("volume", {
        type: "volume.create",
        volume: { id: "volume_one", title: "第一卷", order: 1, summary: "" }
      }),
      step("arc", {
        type: "arc.move",
        id: "arc_one",
        toVolumeId: "volume_one"
      }),
      {
        ...step("arc-second", { type: "arc.delete", id: "arc_one" }, "arc"),
        laneId: "arc",
        generation: 2
      },
      step("independent", { type: "arc.delete", id: "arc_other" })
    ]);
    try {
      await fixture.coordinator.reviewLongAgentEdit({
        runId,
        proposalId: "volume",
        decision: "reject"
      });
      const proposals = fixture.conversation.listEditProposals(runId);
      const expected = ["rejected", "conflict", "conflict", "pending"];
      expect(proposals.map(({ status }) => status)).toEqual(expected);
      // Older builds saved the third proposal as pending after this rejection.
      const historical = proposals.map((proposal) =>
        proposal.id === "arc-second"
          ? { ...proposal, status: "pending" as const }
          : proposal
      );
      expect(countPendingEditReviews([reopen(historical)])).toBe(1);
      const restored = reopen(
        historical.filter(({ id }) => id !== "independent")
      );
      expect(restored.editProposals?.map(({ status }) => status)).toEqual([
        "rejected",
        "conflict",
        "conflict"
      ]);
      expect(countPendingEditReviews([restored])).toBe(0);
      expect(fixture.applyOperations).not.toHaveBeenCalled();
    } finally {
      await fixture.coordinator.dispose();
    }
  });

  it("accepts a reopened manual chain after a failed run without writing a follower early", async () => {
    const previous = createLongProposalRecoveryFixture(
      chain.map((patch) => ({ ...patch, approvalMode: "request-approval" }))
    );
    const restored = reopen(previous.conversation.listEditProposals(runId));
    await previous.coordinator.dispose();
    const fixture = createLongProposalRecoveryFixture(restored.editProposals);
    async function accept(proposalId: string) {
      await fixture.coordinator.reviewLongAgentEdit({
        runId,
        proposalId,
        decision: "accept"
      });
      await fixture.coordinator.drain();
    }
    try {
      await accept(laterId);
      expect(fixture.proposal(laterId).status).toBe("pending");
      expect(fixture.applyOperations).not.toHaveBeenCalled();
      await accept(firstId); // Preview the destructive operation.
      await accept(firstId);
      expect(fixture.proposal().status).toBe("accepted");
      expect(fixture.proposal(laterId).status).toBe("pending");
      expect(fixture.applyOperations).toHaveBeenCalledTimes(1);
      await accept(laterId); // Confirm the follower's newly computed impact.
      expect(fixture.proposal(laterId).status).toBe("accepted");
      expect(fixture.applyOperations).toHaveBeenCalledTimes(2);
      expect(
        countPendingEditReviews([
          reopen(fixture.conversation.listEditProposals(runId))
        ])
      ).toBe(0);
    } finally {
      await fixture.coordinator.dispose();
    }
  });

  it("preserves current conflicts and followers whose prerequisite is missing", async () => {
    const fixture = createLongProposalRecoveryFixture([
      { status: "conflict", statusMessage: "Target no longer exists" },
      {
        ...chain[1],
        predecessorProposalId: "missing",
        status: "conflict",
        proposedText: undefined
      }
    ]);
    try {
      const restored = reopen(fixture.conversation.listEditProposals(runId));
      expect(restored.editProposals?.map(({ status }) => status)).toEqual([
        "conflict",
        "conflict"
      ]);
      expect(restored.editProposals?.[0]?.statusMessage).toBe(
        "Target no longer exists"
      );
    } finally {
      await fixture.coordinator.dispose();
    }
  });

  it("retains a follower after a save failure and resumes it after the predecessor is retried", async () => {
    const fixture = createLongProposalRecoveryFixture(chain);
    try {
      fixture.applyOperations.mockRejectedValueOnce({
        code: "catalog.command_failed",
        message: "Temporary storage failure"
      });
      fixture.coordinator.resumeRecoveredAutomaticAgentEdits();
      await fixture.coordinator.drain();

      expect(fixture.proposal().status).toBe("error");
      expect(fixture.proposal(laterId)).toMatchObject({
        status: "pending",
        proposedText: "删除第一卷"
      });
      expect(fixture.proposal(laterId).statusMessage).toContain(
        fixture.proposal().statusMessage!
      );

      // The first click previews fresh impact; the second confirms that impact.
      const request = {
        runId,
        proposalId: firstId,
        decision: "accept" as const
      };
      await fixture.coordinator.reviewLongAgentEdit(request);
      await fixture.coordinator.drain();
      await fixture.coordinator.reviewLongAgentEdit(request);
      await fixture.coordinator.drain();
      expect(fixture.proposal().status).toBe("accepted");
      expect(fixture.proposal(laterId).status).toBe("accepted");
      expect(fixture.applyOperations).toHaveBeenCalledTimes(3);
    } finally {
      await fixture.coordinator.dispose();
    }
  });

  it("keeps a legacy manual hold reviewable and continues its automatic followers after confirmation", async () => {
    const fixture = createLongProposalRecoveryFixture([
      { approvalMode: "request-approval" },
      chain[1]!
    ]);
    try {
      fixture.coordinator.resumeRecoveredAutomaticAgentEdits();
      await fixture.coordinator.drain();
      expect(fixture.applyOperations).not.toHaveBeenCalled();
      expect(fixture.proposal(laterId).statusMessage).toContain("剧情设计变更");

      const request = {
        runId,
        proposalId: firstId,
        decision: "accept" as const
      };
      await fixture.coordinator.reviewLongAgentEdit(request);
      await fixture.coordinator.drain();
      expect(fixture.applyOperations).not.toHaveBeenCalled();
      await fixture.coordinator.reviewLongAgentEdit(request);
      await fixture.coordinator.drain();
      expect(fixture.proposal().status).toBe("accepted");
      expect(fixture.proposal(laterId).status).toBe("accepted");
    } finally {
      await fixture.coordinator.dispose();
    }
  });

  it("does not block a new conversation in the same book behind an old failed run", async () => {
    const newId = "proposal-new-conversation";
    const fixture = createLongProposalRecoveryFixture([
      { status: "error", statusMessage: "Old save failed" },
      { id: newId, runId: "run-new-conversation" }
    ]);
    try {
      fixture.coordinator.resumeRecoveredAutomaticAgentEdits();
      await fixture.coordinator.drain();
      expect(fixture.proposal().status).toBe("error");
      expect(fixture.proposal(newId).status).toBe("accepted");
      expect(fixture.applyOperations).toHaveBeenCalledTimes(1);
    } finally {
      await fixture.coordinator.dispose();
    }
  });

  it("recovers an old dependent conflict from persisted long proposal targets", async () => {
    const fixture = createLongProposalRecoveryFixture(chain);
    try {
      // Older clients discarded proposedText when the predecessor merely failed.
      const restored = reopen([
        fixture.proposal(),
        {
          ...fixture.proposal(laterId),
          status: "conflict",
          proposedText: undefined
        }
      ]).editProposals?.[1];
      expect(restored).toMatchObject({ status: "pending" });
      fixture.conversation.updateEditProposal(runId, laterId, restored!);
      fixture.coordinator.resumeRecoveredAutomaticAgentEdits();
      await fixture.coordinator.drain();
      expect(fixture.proposal().status).toBe("accepted");
      expect(fixture.proposal(laterId).status).toBe("accepted");
      expect(fixture.applyOperations).toHaveBeenCalledTimes(2);
    } finally {
      await fixture.coordinator.dispose();
    }
  });

  it("never writes a follower when its predecessor was rejected", async () => {
    const fixture = createLongProposalRecoveryFixture([
      { status: "rejected" },
      chain[1]!
    ]);
    try {
      fixture.coordinator.resumeRecoveredAutomaticAgentEdits();
      await fixture.coordinator.drain();
      expect(fixture.proposal(laterId).status).toBe("conflict");
      expect(fixture.applyOperations).not.toHaveBeenCalled();
    } finally {
      await fixture.coordinator.dispose();
    }
  });

  it("keeps a current-version conflict with an explicit status message instead of resetting it to pending", () => {
    const fixture = createLongProposalRecoveryFixture([
      { status: "accepted" },
      chain[1]!
    ]);
    try {
      const restored = reopen([
        fixture.proposal(),
        {
          ...fixture.proposal(laterId),
          status: "conflict",
          proposedText: undefined,
          statusMessage: "目标章节已被删除"
        }
      ]).editProposals?.[1];
      expect(restored).toMatchObject({
        status: "conflict",
        statusMessage: "目标章节已被删除"
      });
    } finally {
      void fixture.coordinator.dispose();
    }
  });
});
