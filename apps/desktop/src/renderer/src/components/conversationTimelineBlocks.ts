import type { LongWorkspaceProposalItem } from "../composables/useLongWorkspaceProposals";
import type { ChatMessage } from "../types/conversation";
import {
  processingDisplayItems,
  type ProcessingDisplayItem,
  type WorkGroupMemberItem
} from "./conversationToolPresentation";

export interface ConversationTimelineBlock {
  id: string;
  /** A note block holds one message the user sent during the reply. */
  kind: "processing" | "note";
  items: ProcessingDisplayItem[];
  startedAt: string;
  endedAt?: string;
  live: boolean;
  /** Part of a reply that the user's mid-run messages divide. */
  segment?: boolean;
}

type ReusableTimelineItem = ProcessingDisplayItem | WorkGroupMemberItem;

function sameEntries(
  left: readonly unknown[],
  right: readonly unknown[]
): boolean {
  return (
    left.length === right.length &&
    left.every((entry, index) => entry === right[index])
  );
}

function indexTimelineItems(
  items: readonly ReusableTimelineItem[],
  index = new Map<string, ReusableTimelineItem>()
): Map<string, ReusableTimelineItem> {
  for (const item of items) {
    index.set(item.id, item);
    if (item.type === "work-group") indexTimelineItems(item.items, index);
  }
  return index;
}

function reuseTimelineItem<Item extends ReusableTimelineItem>(
  previous: Map<string, ReusableTimelineItem>,
  item: Item
): Item {
  const prior = previous.get(item.id);
  if (!prior || prior.type !== item.type) return item;
  if (item.type === "tool-group" && prior.type === "tool-group") {
    return (sameEntries(prior.tools, item.tools) ? prior : item) as Item;
  }
  if (item.type === "subagent" && prior.type === "subagent") {
    return (
      prior.toolCallId === item.toolCallId &&
      prior.createdAt === item.createdAt &&
      sameEntries(prior.runs, item.runs)
        ? prior
        : item
    ) as Item;
  }
  if (item.type === "work-group" && prior.type === "work-group") {
    const members = item.items.map((member) =>
      reuseTimelineItem(previous, member)
    );
    return (
      prior.running === item.running && sameEntries(prior.items, members)
        ? prior
        : { ...item, items: members }
    ) as Item;
  }
  return item;
}

function reuseBlocks(
  blocks: ConversationTimelineBlock[],
  previous?: readonly ConversationTimelineBlock[]
): ConversationTimelineBlock[] {
  if (!previous?.length) return blocks;
  const previousBlocksById = new Map(
    previous.map((block) => [block.id, block])
  );
  const previousItemsById = new Map<string, ReusableTimelineItem>();
  for (const block of previous) {
    indexTimelineItems(block.items, previousItemsById);
  }
  return blocks.map((block) => {
    const items = block.items.map((item) =>
      reuseTimelineItem(previousItemsById, item)
    );
    const prior = previousBlocksById.get(block.id);
    if (
      prior &&
      prior.kind === block.kind &&
      prior.live === block.live &&
      prior.segment === block.segment &&
      prior.startedAt === block.startedAt &&
      prior.endedAt === block.endedAt &&
      sameEntries(prior.items, items)
    ) {
      return prior;
    }
    return { ...block, items };
  });
}

/**
 * One run has one processing summary, including every response and compaction.
 * Once the reply ends, messages the user sent during it stay in view: the
 * summary splits around them instead of folding them away.
 */
export function conversationTimelineBlocks(
  message: ChatMessage,
  longProposalItems: readonly LongWorkspaceProposalItem[] = [],
  previous?: readonly ConversationTimelineBlock[]
): ConversationTimelineBlock[] {
  const items = processingDisplayItems(
    message,
    message.status === "streaming",
    longProposalItems
  );
  if (
    !items.length &&
    !(
      message.status === "streaming" &&
      (message.retry || message.processingStartedAt)
    )
  ) {
    return [];
  }
  const startedAt = message.processingStartedAt ?? message.createdAt;
  const endedAt = message.processingCompletedAt;
  const live = message.status === "streaming";
  if (live || !items.some((item) => item.type === "user_note")) {
    return reuseBlocks(
      [
        {
          id: `processing:${message.id}`,
          kind: "processing",
          items,
          startedAt,
          ...(endedAt ? { endedAt } : {}),
          live
        }
      ],
      previous
    );
  }
  const blocks: ConversationTimelineBlock[] = [];
  let segment: ProcessingDisplayItem[] = [];
  let segmentStart = startedAt;
  function closeSegment(end: string | undefined): void {
    if (segment.length) {
      blocks.push({
        id: blocks.length
          ? `processing:${segment[0]!.id}`
          : `processing:${message.id}`,
        kind: "processing",
        items: segment,
        startedAt: segmentStart,
        ...(end ? { endedAt: end } : {}),
        live: false,
        segment: true
      });
    }
    segment = [];
  }
  for (const item of items) {
    if (item.type !== "user_note") {
      segment.push(item);
      continue;
    }
    closeSegment(item.createdAt);
    blocks.push({
      id: item.id,
      kind: "note",
      items: [item],
      startedAt: item.createdAt,
      live: false
    });
    segmentStart = item.createdAt;
  }
  closeSegment(endedAt);
  return reuseBlocks(blocks, previous);
}
