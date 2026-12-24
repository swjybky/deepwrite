import { effectScope, watch } from "vue";
import { createScopedTranslator } from "../../i18n";
import type { AgentEditProposal, ChatMessage } from "../../types/conversation";
import type { AgentConversationContext } from "./context";

const t = createScopedTranslator("workspace.sendMessage");

/** Accepting is a short local write; beyond this it is treated as lost. */
export const ACCEPTING_STALL_MS = 60_000;
/** A completed auto-approve edit still pending is nudged once before expiring. */
export const AUTO_PENDING_RETRY_MS = 2_000;
export const AUTO_PENDING_STALL_MS = 15_000;

export function isRecoverableAutomaticPendingProposal(
  proposal: AgentEditProposal,
  messageStatus: ChatMessage["status"]
): boolean {
  return (
    proposal.status === "pending" &&
    proposal.approvalMode === "auto-approve" &&
    proposal.staleBase === undefined &&
    messageStatus !== "streaming"
  );
}

function hasFailedPredecessor(
  proposal: AgentEditProposal,
  byId: ReadonlyMap<string, AgentEditProposal>
): boolean {
  const seen = new Set<string>();
  let predecessorId = proposal.predecessorProposalId;
  while (predecessorId && !seen.has(predecessorId)) {
    seen.add(predecessorId);
    const predecessor = byId.get(predecessorId);
    if (!predecessor) return false;
    if (predecessor.status === "error") return true;
    predecessorId = predecessor.predecessorProposalId;
  }
  return false;
}

/** Proposals that still hold the composer back: awaiting a decision or write. */
export function countPendingEditReviews(
  messages: readonly ChatMessage[]
): number {
  let count = 0;
  for (const message of messages) {
    const proposals = message.editProposals ?? [];
    const byId = new Map(proposals.map((proposal) => [proposal.id, proposal]));
    for (const proposal of proposals) {
      if (proposal.status === "accepting") {
        count += 1;
      } else if (
        proposal.status === "pending" &&
        !hasFailedPredecessor(proposal, byId)
      ) {
        count += 1;
      }
    }
  }
  return count;
}

export function hasRecoverableAutomaticPendingEdits(
  messages: readonly ChatMessage[]
): boolean {
  for (const message of messages) {
    const proposals = message.editProposals ?? [];
    const byId = new Map(proposals.map((proposal) => [proposal.id, proposal]));
    for (const proposal of proposals) {
      if (
        isRecoverableAutomaticPendingProposal(proposal, message.status) &&
        !hasFailedPredecessor(proposal, byId)
      ) {
        return true;
      }
    }
  }
  return false;
}

export function hasOnlyRecoverableAutomaticPendingEdits(
  messages: readonly ChatMessage[]
): boolean {
  let sawRecoverable = false;
  for (const message of messages) {
    const proposals = message.editProposals ?? [];
    const byId = new Map(proposals.map((proposal) => [proposal.id, proposal]));
    for (const proposal of proposals) {
      if (proposal.status !== "pending" && proposal.status !== "accepting") {
        continue;
      }
      if (
        proposal.status === "pending" &&
        hasFailedPredecessor(proposal, byId)
      ) {
        continue;
      }
      if (!isRecoverableAutomaticPendingProposal(proposal, message.status)) {
        return false;
      }
      sawRecoverable = true;
    }
  }
  return sawRecoverable;
}

type WatchdogContext = Pick<
  AgentConversationContext,
  "messages" | "updateEditProposal"
> &
  Partial<Pick<AgentConversationContext, "options">>;

/**
 * An `accepting` proposal whose write never settles, or a completed
 * `auto-approve` proposal stranded in `pending`, would block sending for good.
 * After a stall it becomes a retryable error; a late completion cannot
 * overwrite it because settlement checks the decision token and status.
 */
export function createAcceptingWatchdog(
  ctx: WatchdogContext,
  stallMs = ACCEPTING_STALL_MS,
  autoPendingRetryMs = AUTO_PENDING_RETRY_MS,
  autoPendingStallMs = AUTO_PENDING_STALL_MS
): () => void {
  const acceptingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const autoRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const autoStallTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const scope = effectScope(true);
  const acceptingKeys = (): string[] =>
    ctx.messages.value.flatMap((message) =>
      (message.editProposals ?? [])
        .filter((proposal) => proposal.status === "accepting")
        .map((proposal) => `${proposal.runId}\u0000${proposal.id}`)
    );
  const autoPendingKeys = (): string[] =>
    ctx.messages.value.flatMap((message) => {
      const proposals = message.editProposals ?? [];
      const byId = new Map(
        proposals.map((proposal) => [proposal.id, proposal])
      );
      return proposals
        .filter(
          (proposal) =>
            isRecoverableAutomaticPendingProposal(proposal, message.status) &&
            !hasFailedPredecessor(proposal, byId)
        )
        .map((proposal) => `${proposal.runId}\u0000${proposal.id}`);
    });

  function expireAccepting(key: string): void {
    acceptingTimers.delete(key);
    if (!acceptingKeys().includes(key)) return;
    const [runId, proposalId] = key.split("\u0000") as [string, string];
    ctx.updateEditProposal(runId, proposalId, {
      status: "error",
      statusMessage: t("acceptStalled")
    });
  }

  function retryAutoPending(key: string): void {
    autoRetryTimers.delete(key);
    if (!autoPendingKeys().includes(key)) return;
    void Promise.resolve(ctx.options?.onRecoverAutomaticEdits?.()).catch(
      () => undefined
    );
  }

  function expireAutoPending(key: string): void {
    autoStallTimers.delete(key);
    if (!autoPendingKeys().includes(key)) return;
    const [runId, proposalId] = key.split("\u0000") as [string, string];
    ctx.updateEditProposal(runId, proposalId, {
      status: "error",
      statusMessage: t("autoSaveStalled")
    });
  }

  scope.run(() => {
    watch(
      acceptingKeys,
      (keys) => {
        // Accepted edits are written one after another; while any of them
        // settles the queue is moving, so the ones still waiting start over.
        if ([...acceptingTimers.keys()].some((key) => !keys.includes(key))) {
          for (const timer of acceptingTimers.values()) clearTimeout(timer);
          acceptingTimers.clear();
        }
        for (const key of keys) {
          if (!acceptingTimers.has(key))
            acceptingTimers.set(
              key,
              setTimeout(() => expireAccepting(key), stallMs)
            );
        }
      },
      { immediate: true }
    );
    watch(
      autoPendingKeys,
      (keys) => {
        // Edits apply one after another; while any of them settles the queue
        // is moving, so the stall window restarts for the ones still waiting.
        const progressed = [...autoStallTimers.keys()].some(
          (key) => !keys.includes(key)
        );
        if (progressed) {
          for (const timer of autoStallTimers.values()) clearTimeout(timer);
          autoStallTimers.clear();
        }
        for (const key of keys) {
          if (!autoRetryTimers.has(key)) {
            autoRetryTimers.set(
              key,
              setTimeout(() => retryAutoPending(key), autoPendingRetryMs)
            );
          }
          if (!autoStallTimers.has(key)) {
            autoStallTimers.set(
              key,
              setTimeout(() => expireAutoPending(key), autoPendingStallMs)
            );
          }
        }
        for (const [key, timer] of autoRetryTimers) {
          if (keys.includes(key)) continue;
          clearTimeout(timer);
          autoRetryTimers.delete(key);
        }
        for (const [key, timer] of autoStallTimers) {
          if (keys.includes(key)) continue;
          clearTimeout(timer);
          autoStallTimers.delete(key);
        }
      },
      { immediate: true }
    );
  });
  return () => {
    scope.stop();
    for (const timer of acceptingTimers.values()) clearTimeout(timer);
    acceptingTimers.clear();
    for (const timer of autoRetryTimers.values()) clearTimeout(timer);
    autoRetryTimers.clear();
    for (const timer of autoStallTimers.values()) clearTimeout(timer);
    autoStallTimers.clear();
  };
}
