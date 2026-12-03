import { nextTick } from "vue";
import type {
  EditorToolbarAiPrompt,
  WorkspacePaneLayout
} from "@deepwrite/contracts";
import { createScopedTranslator } from "../i18n";
import { uiMessage } from "../ui-feedback";
import type { AgentConversationController } from "./useAgentConversation";

const t = createScopedTranslator("components.editorAiQuickPromptPopover");

export interface EditorAiQuickPromptActionOptions {
  conversation(): AgentConversationController | null | undefined;
  paneLayout(): WorkspacePaneLayout;
  rightCollapsed(): boolean;
  expandConversationPane(): void;
  focusComposer(): void;
  setDraft?(value: string): void;
  preparing?: () => boolean;
  canSend?: () => boolean;
  hasPendingReview?: () => boolean;
  send(): void;
  warning?(message: string): void;
}

export function useEditorAiQuickPromptAction(
  options: EditorAiQuickPromptActionOptions
) {
  const warn = (message: string): void => {
    if (options.warning) options.warning(message);
    else uiMessage.warning(message);
  };

  function focusAfterRender(): void {
    void nextTick(() => {
      options.focusComposer();
    });
  }

  function triggerAiPrompt(item: EditorToolbarAiPrompt): void {
    if (options.paneLayout() === "editor-agent" && options.rightCollapsed()) {
      options.expandConversationPane();
    }

    const controller = options.conversation();
    if (!controller) {
      warn(t("conversationUnavailable"));
      return;
    }

    const writeDraft = (value: string): void => {
      if (options.setDraft) options.setDraft(value);
      else controller.draft.value = value;
    };

    writeDraft(item.prompt);

    if (item.mode === "fill") {
      focusAfterRender();
      return;
    }

    if (options.preparing?.()) {
      focusAfterRender();
      warn(t("sendPreparing"));
      return;
    }

    if (controller.hasPendingEditReview.value || options.hasPendingReview?.()) {
      focusAfterRender();
      warn(t("pendingReviewBlocked"));
      return;
    }

    if (controller.isBusy.value) {
      if (controller.followUps.canQueue.value) {
        const queued = controller.followUps.enqueue([]);
        if (!queued) focusAfterRender();
        return;
      }
      focusAfterRender();
      warn(t("cannotSendRightNow"));
      return;
    }

    const readyToSend =
      (options.canSend ? options.canSend() : true) && controller.canSend.value;
    if (!readyToSend) {
      focusAfterRender();
      warn(t("cannotSendRightNow"));
      return;
    }

    options.send();
  }

  return { triggerAiPrompt };
}
