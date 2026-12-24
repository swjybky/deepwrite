import { describe, expect, it } from "vitest";
import { ref } from "vue";
import type {
  AgentApprovalMode,
  AgentEditProposal,
  ChatMessage
} from "../../types/conversation";
import {
  adoptAutomaticApproval,
  approvalModeForRun,
  messageForEditProposal,
  runPausesForReview
} from "./approvals";

type Context = Parameters<typeof adoptAutomaticApproval>[0];

function proposal(
  id: string,
  patch: Partial<AgentEditProposal> = {}
): AgentEditProposal {
  return {
    id,
    runId: "run",
    status: "pending",
    approvalMode: "request-approval",
    toolCallIds: [id],
    ...patch
  } as AgentEditProposal;
}

function context(
  started: AgentApprovalMode,
  messages: Partial<ChatMessage>[] = []
) {
  const ctx = {
    sessionId: ref("session"),
    approvalMode: ref(started),
    approvalModeByRun: new Map([["run", started]]),
    approvalModeByAttempt: new Map(),
    observedRunByAttempt: new Map(),
    pendingAttemptId: ref(null),
    activeRunId: ref<string | null>("run"),
    runMessageIds: new Map(),
    messages: ref(messages)
  } as unknown as Context;
  ctx.messageForEditProposal = (runId) => messageForEditProposal(ctx, runId);
  return ctx;
}

describe("switching the approval mode during a run", () => {
  it("saves the rest of a reviewed run automatically until switched back", () => {
    const ctx = context("request-approval");
    const mode = () => approvalModeForRun(ctx, "session", "run");
    expect(mode()).toBe("request-approval");
    ctx.approvalMode.value = "auto-approve";
    expect(mode()).toBe("auto-approve");
    // Core still pauses after each step, so its request must be answered.
    expect(runPausesForReview(ctx, "session", "run")).toBe(true);
    ctx.approvalMode.value = "request-approval";
    expect(mode()).toBe("request-approval");
  });

  it("keeps an automatic run automatic: Core never pauses it for review", () => {
    const ctx = context("auto-approve");
    ctx.approvalMode.value = "request-approval";
    expect(approvalModeForRun(ctx, "session", "run")).toBe("auto-approve");
    expect(runPausesForReview(ctx, "session", "run")).toBe(false);
  });

  it("takes over the latest run's waiting cards only", () => {
    const older = proposal("older", { runId: "earlier" });
    const waiting = [proposal("a"), proposal("b")];
    const kept = [
      proposal("conflict", { staleBase: { detectedAt: "2026-12-24" } }),
      proposal("shared", {
        plotStructureTarget: {} as NonNullable<
          AgentEditProposal["plotStructureTarget"]
        >
      }),
      proposal("rejected", { status: "rejected" })
    ];
    const ctx = context("request-approval", [
      { id: "1", role: "assistant", runId: "earlier", editProposals: [older] },
      {
        id: "2",
        role: "assistant",
        runId: "run",
        editProposals: [...waiting, ...kept]
      }
    ]);
    ctx.activeRunId.value = null;
    expect(adoptAutomaticApproval(ctx)).toEqual({
      sessionId: "session",
      runId: "run"
    });
    const automatic = ctx.messages.value
      .flatMap((message) => message.editProposals ?? [])
      .filter((item) => item.approvalMode === "auto-approve")
      .map((item) => item.id);
    expect(automatic).toEqual(["a", "b"]);
  });
});
