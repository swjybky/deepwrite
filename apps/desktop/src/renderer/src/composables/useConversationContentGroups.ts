import { computed } from "vue";
import { isActiveSubagentRun, type ChatMessage } from "../types/conversation";

export const CONVERSATION_RENDER_GROUP_SIZE = 16;
export const CONVERSATION_RENDER_GROUP_THRESHOLD = 64;

export interface ConversationContentGroup {
  id: string;
  messages: ChatMessage[];
  eligible: boolean;
}

function sameMessages(
  left: readonly ChatMessage[],
  right: readonly ChatMessage[]
): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

export function useConversationContentGroups(options: {
  messages: () => readonly ChatMessage[];
  enabled: () => boolean;
  pinnedIds: () => readonly string[];
}) {
  const protectedIds = computed(() => new Set(options.pinnedIds()));
  const groups = computed<ConversationContentGroup[]>((previous) => {
    const messages = options.messages();
    // Keep parent nodes stable when crossing the optimization threshold so
    // existing native selections and focused editors are never reparented.
    const size = CONVERSATION_RENDER_GROUP_SIZE;
    const eligible =
      options.enabled() &&
      messages.length >= CONVERSATION_RENDER_GROUP_THRESHOLD;
    const count = Math.ceil(messages.length / size);
    return Array.from({ length: count }, (_, index) => {
      const items = messages.slice(index * size, (index + 1) * size);
      const id = items[0]!.id;
      const prior = previous?.[index];
      if (
        prior &&
        prior.id === id &&
        prior.eligible === eligible &&
        sameMessages(prior.messages, items)
      ) {
        return prior;
      }
      return {
        id,
        messages: items,
        eligible
      };
    });
  });

  function canDefer(group: {
    eligible: boolean;
    messages: readonly ChatMessage[];
  }): boolean {
    return (
      group.eligible &&
      !group.messages.some(
        (message) =>
          protectedIds.value.has(message.id) ||
          message.status === "streaming" ||
          message.subagentRuns?.some(isActiveSubagentRun)
      )
    );
  }
  return { groups, canDefer };
}
