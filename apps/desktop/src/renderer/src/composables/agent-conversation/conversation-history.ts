import { t } from "../../i18n";
import { computed, type Ref } from "vue";
import type {
  ChatMessage,
  ConversationHistoryItem
} from "../../types/conversation";
import type { AgentConversationPersistenceRecord } from "./types";

interface ActiveSummary {
  title: string;
  preview: string | undefined;
  messageCount: number;
  turnCount: number;
  streaming: boolean;
}

interface IndexedHistoryItem {
  item: ConversationHistoryItem;
  updatedAtMs: number;
}

export function compactConversationText(value: string, limit: number): string {
  // History previews need only a prefix. Do not normalize a multi-MiB reply
  // again on every streamed tail update just to display its first 76 characters.
  let compact = "";
  let space = false;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index]!;
    if (/\s/.test(character)) {
      space = compact.length > 0;
      continue;
    }
    if (space) compact += " ";
    space = false;
    compact += character;
    if (compact.length > limit) return `${compact.slice(0, limit - 1)}…`;
  }
  return compact;
}

function summarizeMessages(messages: readonly ChatMessage[]): ActiveSummary {
  let firstUserMessage: ChatMessage | undefined;
  let turnCount = 0;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]!;
    if (message.role === "user") {
      if (!firstUserMessage) firstUserMessage = message;
      turnCount += 1;
    }
  }
  let lastVisibleMessage: ChatMessage | undefined;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (/\S/.test(message.content)) {
      lastVisibleMessage = message;
      break;
    }
  }
  const lastMessage = messages.at(-1);
  return {
    title: compactConversationText(
      firstUserMessage?.content ??
        t("workspace.conversationHistoryIndex.untitledConversation"),
      42
    ),
    preview: lastVisibleMessage
      ? compactConversationText(lastVisibleMessage.content, 76)
      : undefined,
    messageCount: messages.length,
    turnCount,
    streaming: lastMessage?.status === "streaming"
  };
}

export function historyItemFor(
  conversation: AgentConversationPersistenceRecord,
  currentSessionId: string
): ConversationHistoryItem {
  const summary = summarizeMessages(conversation.messages);
  return {
    title: summary.title,
    preview: summary.preview ?? compactConversationText(conversation.draft, 76),
    messageCount: summary.messageCount,
    turnCount: summary.turnCount,
    sessionId: conversation.sessionId,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    current: conversation.sessionId === currentSessionId
  };
}

function insertSortedHistory(
  others: readonly IndexedHistoryItem[],
  activeItem: ConversationHistoryItem,
  activeUpdatedAtMs: number
): ConversationHistoryItem[] {
  const result = new Array<ConversationHistoryItem>(others.length + 1);
  let inserted = false;
  let write = 0;
  for (let index = 0; index < others.length; index += 1) {
    const entry = others[index]!;
    if (!inserted && activeUpdatedAtMs >= entry.updatedAtMs) {
      result[write++] = activeItem;
      inserted = true;
    }
    result[write++] = entry.item;
  }
  if (!inserted) result[write] = activeItem;
  return result;
}

export function createConversationHistory(options: {
  messages: Readonly<Ref<ChatMessage[]>>;
  draft: Readonly<Ref<string>>;
  sessionId: Readonly<Ref<string>>;
  createdAt: Readonly<Ref<string>>;
  updatedAt: Readonly<Ref<string>>;
  storedConversations: Readonly<Ref<AgentConversationPersistenceRecord[]>>;
  remoteHistoryItems?: Readonly<Ref<ConversationHistoryItem[]>>;
}) {
  // Draft and timestamp changes must not scan messages or clone proposal state.
  // Only message fields used by the visible summary invalidate this cache.
  const activeSummary = computed<ActiveSummary>((previous) => {
    const next = summarizeMessages(options.messages.value);
    if (
      previous &&
      previous.title === next.title &&
      previous.preview === next.preview &&
      previous.messageCount === next.messageCount &&
      previous.turnCount === next.turnCount &&
      previous.streaming === next.streaming
    ) {
      return previous;
    }
    return next;
  });

  // Pre-sort non-active conversations once per history/session change so
  // streaming deltas never re-run Date.parse across every stored session.
  const otherHistorySorted = computed<IndexedHistoryItem[]>(() => {
    const currentId = options.sessionId.value;
    const byId = new Map<string, ConversationHistoryItem>();
    for (const item of options.remoteHistoryItems?.value ?? []) {
      if (item.sessionId !== currentId && item.messageCount > 0) {
        byId.set(item.sessionId, { ...item, current: false });
      }
    }
    for (const conversation of options.storedConversations.value) {
      if (conversation.sessionId === currentId) continue;
      const item = historyItemFor(conversation, currentId);
      if (item.messageCount > 0) byId.set(item.sessionId, item);
      else byId.delete(item.sessionId);
    }
    return Array.from(byId.values(), (item) => ({
      item,
      updatedAtMs: Date.parse(item.updatedAt)
    })).sort((left, right) => right.updatedAtMs - left.updatedAtMs);
  });

  return computed<ConversationHistoryItem[]>((previous) => {
    const summary = activeSummary.value;
    const others = otherHistorySorted.value;
    if (summary.messageCount === 0) {
      return others.map((entry) => entry.item);
    }
    const currentId = options.sessionId.value;
    const preview =
      summary.preview ?? compactConversationText(options.draft.value, 76);

    // While a reply streams and the active summary/other list are unchanged,
    // keep the existing sorted list without tracking per-frame updatedAt ticks.
    // Completion flips summary.streaming to false and commits the final time.
    if (
      summary.streaming &&
      previous &&
      previous.length === others.length + 1 &&
      previous[0]?.sessionId === currentId &&
      previous[0].title === summary.title &&
      previous[0].preview === preview &&
      previous[0].messageCount === summary.messageCount &&
      previous[0].turnCount === summary.turnCount
    ) {
      return previous;
    }

    const updatedAt = options.updatedAt.value;
    const activeItem: ConversationHistoryItem = {
      title: summary.title,
      preview,
      messageCount: summary.messageCount,
      turnCount: summary.turnCount,
      sessionId: currentId,
      createdAt: options.createdAt.value,
      updatedAt,
      current: true
    };
    const activeUpdatedAtMs = Date.parse(updatedAt);
    if (!others.length || activeUpdatedAtMs >= others[0]!.updatedAtMs) {
      const result = new Array<ConversationHistoryItem>(others.length + 1);
      result[0] = activeItem;
      for (let index = 0; index < others.length; index += 1) {
        result[index + 1] = others[index]!.item;
      }
      return result;
    }
    return insertSortedHistory(others, activeItem, activeUpdatedAtMs);
  });
}
