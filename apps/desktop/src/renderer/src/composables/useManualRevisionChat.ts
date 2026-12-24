import { inject, nextTick, onScopeDispose } from "vue";
import type {
  EditorToolbarAiPrompt,
  ManualRevisionRecord,
  UserPromptAttachment
} from "@deepwrite/contracts/renderer";
import { locale } from "../i18n";
import { createScopedTranslator } from "../i18n";
import { uiMessage } from "../ui-feedback";
import {
  buildDistillExperiencePrompt,
  buildMergeExperiencePrompt,
  serializeExperiencesForPrompt,
  serializeManualRevisionsForPrompt,
  type ManualRevisionExperienceSource
} from "../utils/manualRevisionPrompt";
import type { AgentConversationController } from "./useAgentConversation";
import { manualRevisionUiKey } from "./manualRevisionUiBridge";

const t = createScopedTranslator("components.manualRevisions");

export function useManualRevisionChat(options: {
  bookId(): string | undefined;
  /** The composer is mounted and this book can take a message. */
  ready(): boolean;
  controller(): AgentConversationController | null;
  newConversation(): void;
  fill(item: EditorToolbarAiPrompt): void;
  attach(attachment: UserPromptAttachment, send: boolean): boolean | undefined;
}) {
  const bridge = inject(manualRevisionUiKey, null);
  if (!bridge) return;
  const { rememberAttachment } = bridge;
  async function deliver(
    payload: {
      content: string;
      attachmentName: string;
      mediaType: string;
      recordIds: readonly string[];
    },
    prompt: string,
    asNewRun: boolean
  ) {
    const conversation = options.controller();
    if (!conversation) throw new Error();
    const id = crypto.randomUUID();
    const attachment: UserPromptAttachment = {
      kind: "text",
      id,
      name: payload.attachmentName,
      mediaType: payload.mediaType,
      content: payload.content,
      size: new TextEncoder().encode(payload.content).length
    };
    if (asNewRun) {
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
      !options.attach(attachment, asNewRun)
    )
      throw new Error();
  }
  const chat = {
    bookId: options.bookId,
    ready: options.ready,
    async send(records: ManualRevisionRecord[], distill: boolean) {
      const payload = serializeManualRevisionsForPrompt(records, locale.value);
      const prompt = buildDistillExperiencePrompt(
        payload.recordIds.length,
        payload.includedChangeCount,
        locale.value
      );
      await deliver(payload, prompt, distill);
      if (payload.recordIds.length < records.length)
        uiMessage.warning(
          t("sentPartially", { count: payload.recordIds.length })
        );
    },
    async merge(sources: readonly ManualRevisionExperienceSource[]) {
      const payload = serializeExperiencesForPrompt(sources, locale.value);
      await deliver(payload, buildMergeExperiencePrompt(locale.value), true);
      if (payload.truncated) uiMessage.warning(t("mergedPartially"));
    }
  };
  bridge.chat.value = chat;
  onScopeDispose(() => {
    if (bridge.chat.value === chat) bridge.chat.value = undefined;
  });
}
