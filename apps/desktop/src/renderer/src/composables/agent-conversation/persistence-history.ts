import { cloneJsonRecord, cloneMessageForPersistence } from "./clone";
import type { AgentConversationContext } from "./context";
import { historyItemFor } from "./conversation-history";
import type {
  AgentConversationPersistenceRecord,
  AgentConversationPersistenceSnapshot
} from "./types";

export const MAX_STORED_CONVERSATIONS = 2;

type PersistenceHistoryContext = Pick<
  AgentConversationContext,
  | "sessionId"
  | "messages"
  | "draft"
  | "approvalMode"
  | "currentCreatedAt"
  | "currentUpdatedAt"
  | "temperature"
  | "externalAgent"
  | "storedConversations"
  | "storedConversationRecency"
  | "storedConversationSequence"
>;

type StoredConversationEvictionContext = Pick<
  AgentConversationContext,
  | "options"
  | "sessionId"
  | "storedConversations"
  | "storedConversationRecency"
  | "storedConversationSequence"
  | "remoteHistoryItems"
  | "deferredPersistenceSessions"
  | "persistenceJournal"
>;

export function touchStoredConversation(
  ctx: Pick<
    AgentConversationContext,
    "storedConversationRecency" | "storedConversationSequence"
  >,
  sessionId: string
): void {
  ctx.storedConversationSequence += 1;
  ctx.storedConversationRecency.set(sessionId, ctx.storedConversationSequence);
}

/**
 * Keeps at most MAX_STORED_CONVERSATIONS full records in memory when a durable
 * history loader can reload evicted sessions on demand. Active, deferred, and
 * unacknowledged dirty sessions are never evicted.
 */
export function evictStoredConversations(
  ctx: StoredConversationEvictionContext,
  maxStored = MAX_STORED_CONVERSATIONS
): number {
  if (!ctx.options.loadHistoryRecord) return 0;
  const records = ctx.storedConversations.value;
  if (records.length <= maxStored) return 0;

  const activeSessionId = ctx.sessionId.value;
  const deferred = ctx.deferredPersistenceSessions.value;
  const evictable: Array<{
    record: AgentConversationPersistenceRecord;
    order: number;
  }> = [];

  for (const record of records) {
    if (
      record.sessionId === activeSessionId ||
      deferred.has(record.sessionId) ||
      ctx.persistenceJournal.hasPendingChanges(record.sessionId)
    ) {
      continue;
    }
    evictable.push({
      record,
      order: ctx.storedConversationRecency.get(record.sessionId) ?? 0
    });
  }

  const excess = records.length - maxStored;
  if (!evictable.length || excess <= 0) return 0;
  evictable.sort((left, right) => left.order - right.order);
  const toEvict = evictable.slice(0, excess);
  const evictedIds = new Set(toEvict.map(({ record }) => record.sessionId));

  // Preserve up-to-date lightweight history metadata for evicted conversations.
  const remoteById = new Map(
    ctx.remoteHistoryItems.value.map((item) => [item.sessionId, item])
  );
  let remoteChanged = false;
  for (const { record } of toEvict) {
    if (record.messages.length > 0) {
      remoteById.set(record.sessionId, historyItemFor(record, activeSessionId));
      remoteChanged = true;
    }
    ctx.persistenceJournal.forgetSession(record.sessionId);
    ctx.storedConversationRecency.delete(record.sessionId);
  }
  if (remoteChanged) {
    ctx.remoteHistoryItems.value = [...remoteById.values()];
  }
  ctx.storedConversations.value = records.filter(
    (record) => !evictedIds.has(record.sessionId)
  );
  return toEvict.length;
}

export function currentStoredConversation(
  ctx: PersistenceHistoryContext
): AgentConversationPersistenceRecord {
  const externalAgent = ctx.externalAgent.value;
  return {
    sessionId: ctx.sessionId.value,
    messages: ctx.messages.value
      .filter((message) => !message.activityOnly || Boolean(message.runId))
      .map(cloneMessageForPersistence),
    draft: ctx.draft.value,
    approvalMode: ctx.approvalMode.value,
    createdAt: ctx.currentCreatedAt.value,
    updatedAt: ctx.currentUpdatedAt.value,
    temperature: ctx.temperature.value,
    ...(externalAgent ? { externalAgent: { ...externalAgent } } : {})
  };
}

export function hasConversationContent(
  ctx: PersistenceHistoryContext,
  conversation: AgentConversationPersistenceRecord
): boolean {
  return conversation.messages.length > 0;
}

export function storeCurrentConversation(ctx: PersistenceHistoryContext): void {
  const current = currentStoredConversation(ctx);
  const next = ctx.storedConversations.value.filter(
    (conversation) => conversation.sessionId !== current.sessionId
  );
  if (hasConversationContent(ctx, current)) {
    next.push(current);
    touchStoredConversation(ctx, current.sessionId);
  }
  ctx.storedConversations.value = next.sort(
    (left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt)
  );
}

export function capturePersistenceSnapshot(
  ctx: PersistenceHistoryContext
): AgentConversationPersistenceSnapshot {
  storeCurrentConversation(ctx);
  return cloneJsonRecord({
    version: 1 as const,
    activeSessionId: ctx.sessionId.value,
    conversations: ctx.storedConversations.value.filter(
      (conversation) => conversation.messages.length > 0
    )
  });
}
