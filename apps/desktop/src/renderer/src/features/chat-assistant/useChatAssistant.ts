import { computed, ref, shallowRef, type Ref } from "vue";
import type { ConversationPersistenceAdapter } from "../../stores/conversationStore";
import { migrateConversationHistoryKey } from "../../utils/conversationPersistence";

export interface ChatAssistantFeatureOptions {
  ensureModelSettingsLoaded(): Promise<unknown>;
  persistenceAdapter?: ConversationPersistenceAdapter | null;
}

/** A question another page hands over; the user edits and sends it. */
export interface ChatAssistantSeed {
  prompt: string;
  attachment: { name: string; content: string };
}

export interface PendingChatAssistantSeed extends ChatAssistantSeed {
  /** The previous handed-over question, replaced while still unsent. */
  previousPrompt: string;
}

export function useChatAssistant(options: ChatAssistantFeatureOptions) {
  const opened = ref(false);
  const minimized = ref(false);
  const ready = ref(false);
  const seed = shallowRef<PendingChatAssistantSeed | null>(null);
  let previousPrompt = "";
  let migrationPromise: Promise<void> | undefined;
  const visible = computed(
    () => opened.value && !minimized.value && ready.value
  );
  const active = computed(() => opened.value && !minimized.value);

  function prepare(): Promise<void> {
    migrationPromise ??= migrateConversationHistoryKey(
      options.persistenceAdapter ?? null,
      "chat-assistant",
      "chat-assistant:normal"
    ).catch(() => undefined);
    return migrationPromise;
  }

  function open(question?: ChatAssistantSeed): void {
    if (question) {
      seed.value = { ...question, previousPrompt };
      previousPrompt = question.prompt;
    }
    opened.value = true;
    minimized.value = false;
    void prepare().finally(() => {
      ready.value = true;
    });
    void options.ensureModelSettingsLoaded().catch(() => undefined);
  }

  function minimize(): void {
    if (opened.value) minimized.value = true;
  }

  function clearSeed(): void {
    seed.value = null;
  }

  return {
    opened: opened as Readonly<Ref<boolean>>,
    minimized: minimized as Readonly<Ref<boolean>>,
    visible,
    active,
    seed: seed as Readonly<Ref<PendingChatAssistantSeed | null>>,
    clearSeed,
    open,
    minimize
  };
}
