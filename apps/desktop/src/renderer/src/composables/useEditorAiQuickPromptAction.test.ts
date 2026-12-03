import { computed, nextTick, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import type {
  EditorToolbarAiPrompt,
  WorkspacePaneLayout
} from "@deepwrite/contracts";
import type { AgentConversationController } from "./useAgentConversation";
import { useEditorAiQuickPromptAction } from "./useEditorAiQuickPromptAction";

function createMockController(
  overrides: {
    busy?: boolean;
    hasPendingEditReview?: boolean;
    canQueue?: boolean;
    enqueueResult?: boolean;
    runtimeAvailable?: boolean;
  } = {}
) {
  const draft = ref("");
  const isBusy = ref(overrides.busy ?? false);
  const hasPendingEditReview = ref(overrides.hasPendingEditReview ?? false);
  const canQueue = ref(overrides.canQueue ?? true);
  const runtimeAvailable = overrides.runtimeAvailable ?? true;
  const enqueue = vi.fn(() => {
    if (overrides.enqueueResult === false) return false;
    draft.value = "";
    return true;
  });
  const canSend = computed(
    () =>
      runtimeAvailable &&
      !isBusy.value &&
      !hasPendingEditReview.value &&
      draft.value.trim().length > 0
  );
  return {
    draft,
    isBusy,
    hasPendingEditReview,
    canSend,
    followUps: {
      canQueue,
      enqueue
    }
  } as unknown as AgentConversationController & {
    followUps: { enqueue: ReturnType<typeof vi.fn> };
  };
}

const sendPrompt: EditorToolbarAiPrompt = {
  id: "editor-ai-prompt_1",
  name: "Polish",
  prompt: "Please polish this chapter.",
  mode: "send"
};

const fillPrompt: EditorToolbarAiPrompt = {
  id: "editor-ai-prompt_2",
  name: "Continue",
  prompt: "Continue writing from here:",
  mode: "fill"
};

describe("useEditorAiQuickPromptAction", () => {
  it("expands collapsed AI pane in editor-agent layout and focuses composer on fill", async () => {
    const controller = createMockController();
    const layout = ref<WorkspacePaneLayout>("editor-agent");
    const rightCollapsed = ref(true);
    const expandConversationPane = vi.fn(() => {
      rightCollapsed.value = false;
    });
    const focusComposer = vi.fn();
    const send = vi.fn();
    const warning = vi.fn();

    const { triggerAiPrompt } = useEditorAiQuickPromptAction({
      conversation: () => controller,
      paneLayout: () => layout.value,
      rightCollapsed: () => rightCollapsed.value,
      expandConversationPane,
      focusComposer,
      send,
      warning
    });

    triggerAiPrompt(fillPrompt);
    expect(expandConversationPane).toHaveBeenCalledOnce();
    expect(controller.draft.value).toBe(fillPrompt.prompt);
    expect(send).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
    await nextTick();
    expect(focusComposer).toHaveBeenCalledOnce();
  });

  it("writes draft and dispatches send when conversation is idle and ready", () => {
    const controller = createMockController();
    const send = vi.fn();
    const warning = vi.fn();

    const { triggerAiPrompt } = useEditorAiQuickPromptAction({
      conversation: () => controller,
      paneLayout: () => "agent-editor",
      rightCollapsed: () => false,
      expandConversationPane: vi.fn(),
      focusComposer: vi.fn(),
      send,
      warning
    });

    triggerAiPrompt(sendPrompt);
    expect(controller.draft.value).toBe(sendPrompt.prompt);
    expect(send).toHaveBeenCalledOnce();
    expect(warning).not.toHaveBeenCalled();
  });

  it("queues follow-up when AI is busy and queueing is available", () => {
    const controller = createMockController({ busy: true, canQueue: true });
    const send = vi.fn();
    const warning = vi.fn();

    const { triggerAiPrompt } = useEditorAiQuickPromptAction({
      conversation: () => controller,
      paneLayout: () => "agent-editor",
      rightCollapsed: () => false,
      expandConversationPane: vi.fn(),
      focusComposer: vi.fn(),
      send,
      warning
    });

    triggerAiPrompt(sendPrompt);
    expect(controller.followUps.enqueue).toHaveBeenCalledWith([]);
    expect(send).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
  });

  it("preserves draft and warns when conversation is unavailable or blocked", async () => {
    const warning = vi.fn();
    const focusComposer = vi.fn();
    const send = vi.fn();

    const unavailable = useEditorAiQuickPromptAction({
      conversation: () => null,
      paneLayout: () => "agent-editor",
      rightCollapsed: () => false,
      expandConversationPane: vi.fn(),
      focusComposer,
      send,
      warning
    });
    unavailable.triggerAiPrompt(sendPrompt);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();

    const reviewController = createMockController({
      hasPendingEditReview: true
    });
    const blocked = useEditorAiQuickPromptAction({
      conversation: () => reviewController,
      paneLayout: () => "agent-editor",
      rightCollapsed: () => false,
      expandConversationPane: vi.fn(),
      focusComposer,
      send,
      warning
    });
    blocked.triggerAiPrompt(sendPrompt);
    expect(reviewController.draft.value).toBe(sendPrompt.prompt);
    expect(send).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledTimes(2);
    await nextTick();
    expect(focusComposer).toHaveBeenCalledOnce();
  });
});
