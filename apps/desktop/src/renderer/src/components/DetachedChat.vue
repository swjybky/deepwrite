<script setup lang="ts">
import { stageChatDrafts } from "../features/chat-assistant/chatDraftTransfer";
import { onScopeDispose, shallowRef, toRef, watch } from "vue";
import type {
  CatalogIndexSnapshot,
  LongBookSummary
} from "@deepwrite/contracts";
import { deepwriteApi } from "../api/deepwrite";
import { conversationRuntimeRegistryStorePort } from "../composables/conversationRuntimeRegistryStorePort";
import { useAgentConversation } from "../composables/useAgentConversation";
import { useConversationRuntimeRegistryCoordinator } from "../composables/useConversationRuntimeRegistryCoordinator";
import {
  prepareChatTransfer,
  useDetachedCloseGuard
} from "../composables/useDetachedDraft";
import { detachedChatSeed } from "../composables/useDetachedWindows";
import { systemEventCenter } from "../events/systemEventCenter";
import ChatAssistantOverlay from "../features/chat-assistant/ChatAssistantOverlay.vue";
import { createScopedTranslator } from "../i18n";
import { useConversationStore } from "../stores/conversationStore";
import { useSettingsStore } from "../stores/settingsStore";
import { uiMessage } from "../ui-feedback";
import {
  createConversationPersistenceAdapter,
  migrateConversationHistoryKey
} from "../utils/conversationPersistence";
import { uiStorage } from "../utils/uiStorage";

defineProps<{ catalogSnapshot: CatalogIndexSnapshot | null }>();
const api = deepwriteApi();
const t = createScopedTranslator("components.leftSidebar");
const settings = useSettingsStore();
const conversations = useConversationStore();
const modelSettings = toRef(settings, "modelSettings");
const persistenceAdapter = createConversationPersistenceAdapter(
  api?.conversationPersistence,
  { storage: uiStorage() }
);
const registry = useConversationRuntimeRegistryCoordinator({
  store: conversationRuntimeRegistryStorePort(conversations),
  persistenceAdapter,
  modelSettings,
  permissionMode: () => settings.generalSettings.permissionMode,
  defaultExternalAgent: () => null,
  createController: (hooks) =>
    useAgentConversation({
      api: deepwriteApi,
      contextCompactionBudgetTokens: () =>
        settings.generalSettings.contextCompaction.budgetTokens,
      experimentalAntigravityEnabled: () =>
        settings.generalSettings.experimentalAntigravity,
      onContextWarning: (message) => uiMessage.warning(message),
      ...hooks
    }),
  resumeRecovered() {},
  notifications: uiMessage
});
watch(modelSettings, (value) => {
  if (value) registry.applyModelSettingsToConversations(value);
});
onScopeDispose(
  systemEventCenter.subscribeAll((event) => {
    for (const conversation of registry.allConversations())
      conversation.handleEvent(event);
  })
);
onScopeDispose(() => {
  void registry.dispose().then(registry.disposePersistence);
});
useDetachedCloseGuard(async () => {
  if (
    registry
      .allConversations()
      .some(
        (c) =>
          c.isBusy.value || c.activeRunId.value || c.hasPendingEditReview.value
      )
  ) {
    uiMessage.warning(t("chatBusy"));
    return false;
  }
  if (!(await prepareChatTransfer())) return false;
  await conversations.flushPersistence();
  stageChatDrafts(conversations.controllers);
  return true;
});

function clearSeed(): void {
  detachedChatSeed.value = null;
}

const longBooks = shallowRef<readonly LongBookSummary[]>([]);
const ready = shallowRef(false);
void Promise.allSettled([
  registry.hydrateConversationPreferences(),
  migrateConversationHistoryKey(
    persistenceAdapter,
    "chat-assistant",
    "chat-assistant:normal"
  ),
  api?.long.list().then((snapshot) => {
    longBooks.value = snapshot.books;
  })
]).then((results) => {
  if (results.some((result) => result.status === "rejected"))
    uiMessage.warning(t("windowFailed"));
  ready.value = true;
});
</script>

<template>
  <ChatAssistantOverlay
    v-if="ready"
    detached
    active
    :conversation-for-key="registry.conversationForKey"
    :catalog-snapshot="catalogSnapshot"
    :long-books="longBooks"
    :runtime-available="Boolean(api)"
    :seed="detachedChatSeed"
    @seed-applied="clearSeed"
    @minimize="api?.windowFrame?.command('minimize')"
  />
</template>
