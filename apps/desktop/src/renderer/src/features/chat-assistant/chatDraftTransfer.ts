import type { AgentConversationController } from "../../composables/useAgentConversation";
import { optionalUiStorage } from "../../utils/uiStorage";

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type DraftSource = Pick<AgentConversationController, "messages" | "draft">;
const transferKey = (id: string) => "deepwrite:unsent:" + id;

// The conversation journal deliberately excludes sessions without messages.
// Transfer only those drafts, keyed by the assistant mode, without creating history.
export function stageChatDrafts(
  controllers: ReadonlyMap<string, DraftSource>,
  storage: DraftStorage | null = optionalUiStorage()
) {
  for (const [id, controller] of controllers) {
    if (!id.startsWith("chat-assistant:")) continue;
    if (!controller.messages.value.length && controller.draft.value) {
      if (!storage) throw new Error("Draft storage unavailable");
      storage.setItem(transferKey(id), controller.draft.value);
    } else storage?.removeItem(transferKey(id));
  }
}
export function takeChatDraft(
  id: string,
  controller: DraftSource,
  storage: DraftStorage | null = optionalUiStorage()
) {
  if (controller.messages.value.length || controller.draft.value) return;
  const value = storage?.getItem(transferKey(id));
  if (!value) return;
  controller.draft.value = value;
  storage?.removeItem(transferKey(id));
}
