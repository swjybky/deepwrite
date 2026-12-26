import {
  computed,
  effectScope,
  shallowReactive,
  shallowRef,
  watch,
  type Ref
} from "vue";
import type {
  AgentUserInputRequestedPayload,
  AgentWriteApprovalResponse,
  AgentWriteApprovalResult,
  ProposalSettlementStatus
} from "@deepwrite/contracts";
import {
  PROPOSAL_SETTLEMENT_TITLE_MAX_LENGTH,
  WRITE_APPROVAL_MAX_TOOL_CALLS,
  WRITE_APPROVAL_QUESTION_ID
} from "@deepwrite/contracts/renderer";
import type {
  AgentApprovalMode,
  ChatMessage,
  GraphApproval
} from "../../types/conversation";
import type { AgentUserInputController } from "./user-input";
import { settlementStatus, toSettlement } from "./proposal-settlements";

/** One proposal the paused run waits for; `waiting` still needs the user. */
export interface WriteApprovalItem {
  key: string;
  state: "waiting" | ProposalSettlementStatus;
  result: Omit<AgentWriteApprovalResult, "status">;
  /** Saved without the user, who chose automatic saving. */
  automatic?: boolean;
  /** Conversation edit proposals, which the waiting card can review in bulk. */
  review?: { runId: string; proposalId: string; reviewable: boolean };
}

export type WriteApprovalRequest = AgentUserInputRequestedPayload & {
  writeApproval: NonNullable<AgentUserInputRequestedPayload["writeApproval"]>;
};

/**
 * Proposals outside conversation messages (the long-form review queue)
 * report through a source; an item that disappears was rejected.
 */
export type WriteApprovalSource = (
  request: WriteApprovalRequest,
  /** The user switched to automatic saving: a failed save no longer waits. */
  automatic: boolean
) => WriteApprovalItem[];

const sources = shallowReactive(new Set<WriteApprovalSource>());

export function registerWriteApprovalSource(
  source: WriteApprovalSource
): () => void {
  sources.add(source);
  return () => sources.delete(source);
}

export function clipWriteApprovalTitle(title: string): string {
  return title.trim().slice(0, PROPOSAL_SETTLEMENT_TITLE_MAX_LENGTH) || "—";
}

function proposalItems(
  messages: readonly ChatMessage[],
  request: WriteApprovalRequest,
  automatic: boolean
): WriteApprovalItem[] {
  const toolCallIds = new Set(request.writeApproval.toolCallIds);
  const items: WriteApprovalItem[] = [];
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const proposal of message.editProposals ?? []) {
      if (
        proposal.runId !== request.runId ||
        !proposal.toolCallIds.some((id) => toolCallIds.has(id))
      )
        continue;
      // A failed save still waits: the user retries it or rejects it. With
      // automatic saving the run goes on and learns that it was not written.
      const settled = settlementStatus(proposal);
      const status = automatic
        ? (settled ??
          (proposal.status === "pending" && proposal.staleBase
            ? "conflict"
            : undefined))
        : proposal.status === "error"
          ? undefined
          : settled;
      const { status: _status, ...settlement } = toSettlement(
        proposal,
        status ?? "saved"
      );
      const edited =
        status === "saved" && proposal.userEditedText !== undefined;
      items.push({
        key: `proposal:${proposal.id}`,
        state: status ?? "waiting",
        automatic: automatic && proposal.approvalMode === "auto-approve",
        result: {
          ...settlement,
          toolCallIds: proposal.toolCallIds.filter((id) => toolCallIds.has(id)),
          ...(edited
            ? {
                edited: true,
                editedText: proposal.userEditedText,
                ...(proposal.userEditedTextTruncated
                  ? { editedTextTruncated: true }
                  : {})
              }
            : {})
        },
        review: {
          runId: proposal.runId,
          proposalId: proposal.id,
          reviewable: proposal.status === "pending" && !proposal.staleBase
        }
      });
    }
  }
  return items;
}

function isWaiting(item: WriteApprovalItem): boolean {
  return item.state === "waiting";
}

function response(
  items: readonly WriteApprovalItem[]
): AgentWriteApprovalResponse {
  const listed = items.slice(0, WRITE_APPROVAL_MAX_TOOL_CALLS);
  return {
    items: listed.map((item) => ({
      ...item.result,
      status: item.state === "waiting" ? "failed" : item.state
    })),
    ...(items.length > listed.length
      ? { omittedCount: items.length - listed.length }
      : {})
  };
}

/**
 * Keeps a paused user-review run on hold until every proposal of the step is
 * settled, then reports the outcomes and lets the run continue.
 */
export function createWriteApprovalWatcher(
  options: {
    messages: Ref<ChatMessage[]>;
    userInput: AgentUserInputController;
    approvalMode?: Ref<AgentApprovalMode>;
    /** Saves a graph card, which no proposal queue handles. */
    saveGraph?(card: GraphApproval): Promise<unknown>;
  },
  /** How long to wait for proposals that have not reached the window. */
  missingGraceMs = 5_000
) {
  const scope = effectScope(true);
  const items = shallowRef<WriteApprovalItem[] | null>(null);
  const submitFailed = shallowRef(false);
  let seen = new Map<string, WriteApprovalItem>();
  let seenRequestId = "";
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  // A failed submission restores the request before `submit` returns.
  let submittingRequest: WriteApprovalRequest | null = null;

  const request = computed((): WriteApprovalRequest | null => {
    const pending = options.userInput.request.value;
    return pending?.source === "write_approval" && pending.writeApproval
      ? (pending as WriteApprovalRequest)
      : null;
  });

  const automatic = computed(
    () => options.approvalMode?.value === "auto-approve"
  );
  const failedGraphs = shallowReactive(new Set<string>());

  function graphCards(pending: WriteApprovalRequest): GraphApproval[] {
    return options.messages.value
      .filter((message) => message.runId === pending.runId)
      .flatMap((message) => message.graphApprovals ?? [])
      .filter((card) =>
        pending.writeApproval.toolCallIds.includes(card.toolCallId)
      );
  }

  function clearGrace(): void {
    if (graceTimer) clearTimeout(graceTimer);
    graceTimer = undefined;
  }

  async function submit(list: readonly WriteApprovalItem[]): Promise<void> {
    const pending = request.value;
    if (!pending || submittingRequest === pending) return;
    clearGrace();
    submittingRequest = pending;
    submitFailed.value = false;
    try {
      const ok = await options.userInput.submit(
        [{ id: WRITE_APPROVAL_QUESTION_ID, text: "settled" }],
        response(list)
      );
      if (!ok && request.value === pending) submitFailed.value = true;
    } finally {
      if (submittingRequest === pending) submittingRequest = null;
    }
  }

  const unregisterGraphs = registerWriteApprovalSource((pending) => {
    if (pending !== request.value) return [];
    return graphCards(pending).map((card) => ({
      key: "graph:" + card.toolCallId,
      state:
        automatic.value &&
        card.state === "waiting" &&
        failedGraphs.has(card.toolCallId)
          ? ("failed" as const)
          : card.state,
      result: {
        title: clipWriteApprovalTitle(card.details.title),
        toolCallIds: [card.toolCallId]
      }
    }));
  });
  const savingGraphs = new Set<string>();
  function saveGraphs(cards: readonly GraphApproval[]): void {
    for (const card of cards) {
      const id = card.toolCallId;
      if (
        card.state !== "waiting" ||
        savingGraphs.has(id) ||
        failedGraphs.has(id)
      )
        continue;
      savingGraphs.add(id);
      void options
        .saveGraph?.(card)
        .catch(() => failedGraphs.add(id))
        .finally(() => savingGraphs.delete(id));
    }
  }
  scope.run(() => {
    watch(
      () => (automatic.value && request.value ? graphCards(request.value) : []),
      (cards) => saveGraphs(cards),
      { immediate: true }
    );
    const current = computed(() => {
      const pending = request.value;
      if (!pending) return null;
      return [
        ...proposalItems(options.messages.value, pending, automatic.value),
        ...[...sources]
          .flatMap((source) => source(pending, automatic.value))
          .map((item) => ({
            ...item,
            automatic: item.automatic ?? automatic.value
          }))
      ];
    });
    watch(
      current,
      (list) => {
        const pending = request.value;
        if (!pending || !list) {
          clearGrace();
          items.value = null;
          return;
        }
        if (seenRequestId !== pending.requestId) {
          seen = new Map();
          seenRequestId = pending.requestId;
          submitFailed.value = false;
        }
        const present = new Set(list.map(({ key }) => key));
        for (const item of list) seen.set(item.key, item);
        const merged = [...seen.values()].map((item) =>
          present.has(item.key) || !isWaiting(item)
            ? item
            : { ...item, state: "rejected" as const }
        );
        items.value = merged;
        if (submitFailed.value || submittingRequest === pending) return;
        if (!merged.length) {
          graceTimer ??= setTimeout(() => {
            graceTimer = undefined;
            if (request.value === pending && !items.value?.length)
              void submit([]);
          }, missingGraceMs);
          return;
        }
        clearGrace();
        if (!merged.some(isWaiting)) void submit(merged);
      },
      { immediate: true }
    );
  });

  return {
    /** Automatic saving settles the step, so there is nothing to show the user. */
    handledAutomatically: computed(
      () =>
        request.value !== null &&
        automatic.value &&
        !submitFailed.value &&
        !items.value?.some((item) => isWaiting(item) && !item.automatic)
    ),
    /** The paused step's proposals; null while no write approval is pending. */
    items,
    submitFailed,
    /** Retries reporting after a failed submission. */
    retry(): void {
      if (items.value && !items.value.some(isWaiting)) void submit(items.value);
    },
    stop(): void {
      clearGrace();
      unregisterGraphs();
      scope.stop();
    }
  };
}
