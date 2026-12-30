import { createScopedTranslator } from "../i18n";
import type {
  ConversationHistoryApi,
  ConversationHistoryJson,
  ConversationHistoryRecord,
  ConversationHistorySession
} from "@deepwrite/contracts";
import { CONVERSATION_HISTORY_PAGE_BYTES } from "@deepwrite/contracts/renderer";
import type {
  HistoryDetailTarget,
  ConversationHistoryReadSession
} from "../composables/conversation-history-reader";
import { clonePersistenceRecord } from "../composables/agent-conversation/persistence-changes";
import { awaitHistoryResponse } from "../composables/conversation-history-reader/cancellation";
import {
  HistoryReadCancelledError,
  HistoryReadConflictError
} from "../composables/conversation-history-reader/types";

const t = createScopedTranslator("workspace.conversationHistoryRecordLoader");

const RECORD_FIELDS = new Set([
  "sessionId",
  "createdAt",
  "updatedAt",
  "draft",
  "approvalMode",
  "temperature"
]);

function setLoadedField(
  target: ConversationHistoryRecord,
  path: readonly (string | number)[],
  value: ConversationHistoryJson
) {
  let parent: ConversationHistoryJson = target;
  for (const part of path.slice(0, -1)) {
    if (!parent || typeof parent !== "object")
      throw new Error(t("invalidHistoryFieldPath"));
    parent = Reflect.get(parent, part) as ConversationHistoryJson;
  }
  const key = path.at(-1);
  if (key === undefined || !parent || typeof parent !== "object")
    throw new Error(t("invalidHistoryFieldPath"));
  Object.defineProperty(parent, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true
  });
}

async function materializeForActiveController(
  reader: ConversationHistoryReadSession,
  target: HistoryDetailTarget,
  signal?: AbortSignal
): Promise<ConversationHistoryJson> {
  // The active controller still owns its full functional message record. This
  // explicit materialization is not retained by the bounded projection cache.
  const chunks: string[] = [];
  for await (const part of reader.streamDetail(target, signal))
    chunks.push(part.chunk);
  const text = chunks.length === 1 ? chunks[0]! : chunks.join("");
  return target.encoding === "text"
    ? text
    : (JSON.parse(text) as ConversationHistoryJson);
}

/** Only the selected session is materialized; other sessions remain lightweight history items. */
export async function loadConversationHistoryRecord(
  api: ConversationHistoryApi,
  key: string,
  sessionId: string,
  options: {
    signal?: AbortSignal;
    session?: ConversationHistorySession;
    allowDeleted?: boolean;
    inlineEmptyToolCalls?: boolean;
  } = {}
) {
  if (options.signal?.aborted) throw new HistoryReadCancelledError();
  const session =
    options.session ??
    (await awaitHistoryResponse(
      api.session({ key, sessionId, maxBytes: 64 * 1024 }),
      [options.signal]
    ));
  if (!session || (session.deleted && !options.allowDeleted))
    throw new Error(t("thisConversationNoLongerExistsOrHasBeenDeleted"));
  if (options.signal?.aborted) throw new HistoryReadCancelledError();
  let reader: ConversationHistoryReadSession | undefined;
  async function getDetailReader(): Promise<ConversationHistoryReadSession> {
    if (reader) return reader;
    const { createConversationHistoryReader } =
      await import("../composables/conversation-history-reader");
    if (options.signal?.aborted) throw new HistoryReadCancelledError();
    reader = createConversationHistoryReader(api).openSession(
      key,
      sessionId,
      session!.revision
    );
    return reader;
  }
  try {
    const metadataDetails = session.metadataDetails ?? [];
    const metadata = metadataDetails.length
      ? clonePersistenceRecord(session.metadata)
      : session.metadata;
    for (const reference of metadataDetails) {
      if (
        reference.path.length &&
        !RECORD_FIELDS.has(String(reference.path[0]))
      )
        continue;
      const value = await materializeForActiveController(
        await getDetailReader(),
        { ...reference, kind: "metadata" },
        options.signal
      );
      if (reference.path.length)
        setLoadedField(metadata, reference.path, value);
      else {
        if (!value || typeof value !== "object" || Array.isArray(value))
          throw new Error(t("invalidHistoryMetadata"));
        for (const field of RECORD_FIELDS) {
          if (Object.hasOwn(value, field))
            setLoadedField(metadata, [field], value[field]!);
        }
      }
    }
    const messages: ConversationHistoryRecord[] = [];
    let afterPosition: number | undefined;
    for (;;) {
      if (options.signal?.aborted) throw new HistoryReadCancelledError();
      const page = await awaitHistoryResponse(
        api.messages({
          afterPosition,
          limit: 100,
          key,
          sessionId,
          ...(options.inlineEmptyToolCalls === true && {
            inlineEmptyToolCalls: true
          }),
          maxBytes: CONVERSATION_HISTORY_PAGE_BYTES
        }),
        [options.signal]
      );
      if (options.signal?.aborted) throw new HistoryReadCancelledError();
      if (
        page.revision !== session.revision ||
        page.generation !== session.generation
      )
        throw new HistoryReadConflictError(session.revision, page.revision);
      for (const message of page.messages) {
        let value = message.details.length
          ? clonePersistenceRecord(message.value)
          : (message.value as ConversationHistoryRecord);
        for (const reference of message.details) {
          const detail = await materializeForActiveController(
            await getDetailReader(),
            {
              ...reference,
              path: [...reference.path],
              messageId: message.messageId
            },
            options.signal
          );
          if (reference.path.length)
            setLoadedField(value, reference.path, detail);
          else {
            if (!detail || typeof detail !== "object" || Array.isArray(detail))
              throw new Error(t("invalidHistoryMessageFormat"));
            value = detail;
          }
        }
        if (value.id !== message.messageId)
          throw new Error(
            t("historyMessageIdentifiersDoNotMatchTheCurrentConversation")
          );
        messages.push(value);
      }
      if (page.nextPosition === null) break;
      if (afterPosition !== undefined && page.nextPosition <= afterPosition)
        throw new Error(t("theHistoryPaginationCursorDidNotAdvance"));
      afterPosition = page.nextPosition;
    }
    if (messages.length !== session.messageCount)
      throw new Error(
        t("historyMessageCountValidationFailedTheCurrentConversationHas")
      );
    const { parsePersistenceRecord } =
      await import("../composables/agent-conversation/persistence-snapshot");
    const record = parsePersistenceRecord({ ...metadata, sessionId, messages });
    if (!record)
      throw new Error(t("conversationHistoryCouldNotBeFullyReadTheOriginal"));
    return record;
  } finally {
    reader?.dispose();
  }
}
