import { reactive } from "vue";
import type {
  AgentContextCompactionPayload,
  ContextCompactionRequest,
  ConversationCheckpoint
} from "@deepwrite/contracts";
import type {
  ChatContextCompaction,
  ChatMessage
} from "../../types/conversation";

const MAX_COMPACTIONS_PER_MESSAGE = 8;

export function boundedCompactions(
  items: ChatContextCompaction[]
): ChatContextCompaction[] {
  const tail = items.slice(-MAX_COMPACTIONS_PER_MESSAGE);
  const latest = [...items]
    .reverse()
    .find((item) => item.status === "completed" && item.checkpoint);
  if (latest && !tail.includes(latest)) return [latest, ...tail.slice(1)];
  return tail;
}

/** Folds one `agent.context_compaction` event into the run's message. */
export function applyContextCompactionEvent(
  message: ChatMessage,
  payload: AgentContextCompactionPayload,
  eventId: string,
  timestamp: string
): void {
  const items = [...(message.contextCompactions ?? [])];
  let running = -1;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (item.status === "running" && item.reason === payload.reason) {
      running = index;
      break;
    }
  }
  const next: ChatContextCompaction = {
    id: running >= 0 ? items[running]!.id : eventId,
    status: payload.phase === "started" ? "running" : payload.phase,
    reason: payload.reason,
    createdAt: running >= 0 ? items[running]!.createdAt : timestamp,
    ...(payload.phase !== "started" ? { completedAt: timestamp } : {}),
    ...(payload.level ? { level: payload.level } : {}),
    ...(payload.tokensBefore !== undefined
      ? { tokensBefore: payload.tokensBefore }
      : {}),
    ...(payload.tokensAfter !== undefined
      ? { tokensAfter: payload.tokensAfter }
      : {}),
    ...(payload.checkpoint ? { checkpoint: payload.checkpoint } : {}),
    ...(payload.errorMessage ? { errorMessage: payload.errorMessage } : {})
  };
  if (running >= 0 && payload.phase !== "started") items[running] = next;
  else {
    items.push(next);
    (message.processingSteps ??= []).push({
      id: `compaction:${next.id}`,
      type: "compaction",
      compactionId: next.id,
      createdAt: timestamp
    });
  }
  message.contextCompactions = boundedCompactions(items);
}

export interface ConversationCheckpointLocation {
  checkpoint: ConversationCheckpoint;
  /** Messages from here on are kept verbatim after the checkpoint. */
  keepFrom: number;
}

function precedingUserIndex(
  messages: readonly ChatMessage[],
  index: number
): number {
  for (let cursor = index; cursor >= 0; cursor -= 1) {
    if (messages[cursor]?.role === "user") return cursor;
  }
  return Math.max(0, index);
}

/**
 * The newest checkpoint in `messages` and the first message it did not
 * summarize: the run named `firstKeptRunId`, else the compacting run itself.
 */
export function latestConversationCheckpoint(
  messages: readonly ChatMessage[]
): ConversationCheckpointLocation | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.role !== "assistant") continue;
    const checkpoint = [...(message.contextCompactions ?? [])]
      .reverse()
      .find(
        (item) => item.status === "completed" && item.checkpoint
      )?.checkpoint;
    if (!checkpoint) continue;
    const keptRun = checkpoint.firstKeptRunId
      ? messages.findIndex(
          (candidate) =>
            candidate.role === "assistant" &&
            candidate.runId === checkpoint.firstKeptRunId
        )
      : -1;
    if (keptRun >= 0 && keptRun <= index) {
      return {
        checkpoint,
        keepFrom: precedingUserIndex(messages, keptRun - 1)
      };
    }
    const timestamp = checkpoint.firstKeptCreatedAt;
    const keptMessage = timestamp
      ? messages.findIndex((item) => item.createdAt === timestamp)
      : -1;
    // Unknown legacy boundaries must not silently drop unsummarized decisions.
    return {
      checkpoint,
      keepFrom: keptMessage >= 0 ? precedingUserIndex(messages, keptMessage) : 0
    };
  }
  return undefined;
}

const pendingRequests = reactive(new Map<string, ContextCompactionRequest>());

/** Manual compaction is applied before the next reply in that conversation. */
export function requestContextCompaction(
  sessionId: string,
  instructions?: string
): void {
  const trimmed = instructions?.trim();
  pendingRequests.set(sessionId, trimmed ? { instructions: trimmed } : {});
}

export function cancelContextCompaction(sessionId: string): void {
  pendingRequests.delete(sessionId);
}

export function pendingContextCompaction(
  sessionId: string
): ContextCompactionRequest | undefined {
  return pendingRequests.get(sessionId);
}
