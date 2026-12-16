import { inject, nextTick, onScopeDispose } from "vue";
import type {
  EditorToolbarAiPrompt,
  ManualRevisionRecord,
  UserPromptAttachment
} from "@deepwrite/contracts/renderer";
import { locale } from "../i18n";
import {
  buildDistillExperiencePrompt,
  serializeManualRevisionsForPrompt
} from "../utils/manualRevisionPrompt";
import type { AgentConversationController } from "./useAgentConversation";
import { manualRevisionUiKey } from "./manualRevisionUiBridge";

export function useManualRevisionChat(options: {
  controller(): AgentConversationController | null;
  newConversation(): void;
  fill(item: EditorToolbarAiPrompt): void;
  attach(attachment: UserPromptAttachment, send: boolean): boolean | undefined;
}) {
  const bridge = inject(manualRevisionUiKey, null);
  if (!bridge) return;
  const { rememberAttachment } = bridge;
  async function send(records: ManualRevisionRecord[], distill: boolean) {
    const conversation = options.controller();
    if (!conversation) throw new Error();
    const payload = serializeManualRevisionsForPrompt(records, locale.value);
    const prompt = buildDistillExperiencePrompt(
      records.length,
      payload.includedChangeCount,
      locale.value
    );
    const id = crypto.randomUUID();
    const attachment: UserPromptAttachment = {
      kind: "text",
      id,
      name: payload.attachmentName,
      mediaType: payload.mediaType,
      content: payload.content,
      size: new TextEncoder().encode(payload.content).length
    };
    if (distill) {
      if (conversation.isBusy.value) throw new Error();
      const previous = conversation.sessionId.value;
      options.newConversation();
      if (conversation.sessionId.value === previous) throw new Error();
    }
    const session = conversation.sessionId.value;
    rememberAttachment(id, payload.recordIds);
    options.fill({ id, name: attachment.name, prompt, mode: "fill" });
    await nextTick();
    if (
      options.controller() !== conversation ||
      conversation.sessionId.value !== session ||
      !options.attach(attachment, distill)
    )
      throw new Error();
  }
  bridge.chat.value = send;
  onScopeDispose(() => {
    if (bridge.chat.value === send) bridge.chat.value = undefined;
  });
}
