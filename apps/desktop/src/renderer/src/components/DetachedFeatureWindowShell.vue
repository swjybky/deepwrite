<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  onScopeDispose,
  shallowRef,
  watchEffect
} from "vue";
import type {
  CatalogIndexSnapshot,
  DetachedWindowKey,
  MarketplaceSession
} from "@deepwrite/contracts";
import { MORE_FEATURE_IDS } from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../api/deepwrite";
import { selectDetachedTeam } from "../composables/useDetachedDraft";
import {
  requestMain,
  useDetachedWindows,
  useWindowSync
} from "../composables/useDetachedWindows";
import { useBookAnalysisFeatures } from "../composables/useBookAnalysisFeatures";
import { useLazySubagentAuthoringController } from "../composables/useLazyFeatureControllers";
import { useSettingsFeatureCoordinator } from "../composables/useSettingsFeatureCoordinator";
import { buildSidebarModule } from "../composables/workspaceFeatureHostModule";
import { systemEventCenter } from "../events/systemEventCenter";
import { createScopedTranslator } from "../i18n";
import { takeInitialGeneralSettings } from "../i18n/bootstrap";
import { formatError } from "../i18n/errors";
import { useSettingsStore } from "../stores/settingsStore";
import { marketplaceLoginPromptOpen } from "../stores/marketplaceLoginPrompt";
import { uiMessage } from "../ui-feedback";
import AppIcon from "./AppIcon.vue";
import ConfirmHost from "./ConfirmHost.vue";
import ToastHost from "./ToastHost.vue";
import WindowFrame from "./WindowFrame.vue";
import {
  MarketplaceLoginDialog,
  WorkspaceFeatureModules
} from "./lazyAppComponents";
import { moreFeatures } from "./sidebarMoreFeatures";
import type { WorkspaceFeatureModule } from "./WorkspaceFeatureModules.types";

const DetachedChat = defineAsyncComponent(() => import("./DetachedChat.vue"));
const props = defineProps<{ windowKey: DetachedWindowKey }>();
const t = createScopedTranslator("components.windowFrame");
const sidebar = createScopedTranslator("components.leftSidebar");
const { isPinned, setPinned, returnToMain } = useDetachedWindows();
const pinned = computed(() => isPinned(props.windowKey));
const pinLabel = computed(() => t(pinned.value ? "unpinWindow" : "pinWindow"));

const id = MORE_FEATURE_IDS.find(
  (id) => "more-feature:" + id === props.windowKey
);
const feature =
  id === undefined || id === "agent-teams"
    ? "agent-team"
    : id === "skill-marketplace"
      ? "marketplace"
      : id;
const item = moreFeatures.find(
  (item) =>
    item.id === (id === "agent-team-marketplace" ? "skill-marketplace" : id)
);
const isPreset = id === "dw-preset-workbench";
const title = computed(() => {
  if (isPreset) return sidebar("dwPresets");
  return item
    ? sidebar("moreFeatures") + " · " + item.label
    : sidebar("agentTeams");
});
watchEffect(() => {
  document.title = title.value;
});

const api = deepwriteApi();
const settingsStore = useSettingsStore();
const initial = takeInitialGeneralSettings();
if (initial) settingsStore.markLoaded("general", initial.settings);
useWindowSync();

const catalogSnapshot = shallowRef<CatalogIndexSnapshot | null>(null);
const session = shallowRef<MarketplaceSession | null>(null);
const analysis = useBookAnalysisFeatures(deepwriteApi);
const features = {
  longBookAnalysis: analysis.longBookAnalysisFeature,
  longBookDecomposition: analysis.longBookDecompositionFeature,
  revisionAnalysis: analysis.revisionAnalysisFeature,
  shortBookAnalysis: analysis.shortBookAnalysisFeature,
  subagentAuthoring: useLazySubagentAuthoringController({ api: deepwriteApi })
};
const controllers = {
  "agent-team": features.subagentAuthoring,
  "long-book-analysis": features.longBookAnalysis,
  "short-book-analysis": features.shortBookAnalysis,
  "long-book-decomposition": features.longBookDecomposition,
  "revision-analysis": features.revisionAnalysis
};
const controller = Object.hasOwn(controllers, feature)
  ? controllers[feature as keyof typeof controllers]
  : null;
const settings = useSettingsFeatureCoordinator({
  api: deepwriteApi,
  settingsStore,
  notifications: uiMessage,
  onModelsLoaded(value) {
    analysis.configureAnalysisModels(value.models, value.defaultModelId);
  }
});
const module = computed<WorkspaceFeatureModule | null>(() => {
  if (feature === "chat-assistant") return null;
  if (feature === "device-sync")
    return {
      kind: feature,
      prepareSync: () => requestMain({ type: "prepareSync" }),
      async refreshSync() {
        await requestMain({ type: "refreshSync" });
      }
    };
  return buildSidebarModule(
    feature,
    { api: deepwriteApi, settingsStore, catalogSnapshot, features },
    0,
    session.value
  );
});

function failed(error: unknown) {
  uiMessage.error(formatError(error, t("windowActionFailedTryAgain")));
}
async function loadCatalog() {
  if (api) catalogSnapshot.value = await api.catalog.index();
}
function refreshCatalog() {
  void loadCatalog().catch(failed);
  void requestMain({ type: "refreshCatalog" });
}

if (feature === "agent-team") {
  selectDetachedTeam(
    new URLSearchParams(window.location.search).get("teamId") ?? undefined
  );
}
const marketplace =
  feature === "marketplace" || feature === "agent-team-marketplace";
if (api) {
  if (!initial)
    void settingsStore
      .ensureLoaded(
        "general",
        async () => (await api.generalSettings.list()).settings
      )
      .catch(failed);
  if (controller || marketplace || feature === "chat-assistant")
    void loadCatalog().catch(failed);
  if (marketplace || feature === "agent-team")
    void settings.loadAgentTeamSettings();
  if (marketplace)
    void api.marketplace
      .session({ preferCached: true })
      .then((value) => {
        session.value ??= value;
      })
      .catch(failed);
  if (
    controller ||
    [
      "book-identity",
      "style-comparison",
      "long-material-pack",
      "dw-preset-workbench",
      "chat-assistant"
    ].includes(feature)
  )
    void settings.loadModelSettings();
  onScopeDispose(
    api.events.subscribe((event) => {
      systemEventCenter.publish(event);
      controller?.handleEvent(event);
    })
  );
  void controller?.ensureLoaded().catch(failed);
}
onScopeDispose(() => {
  features.subagentAuthoring.dispose();
  analysis.disposeAnalysisFeatures();
});
</script>

<template>
  <WindowFrame>
    <template #titlebar>
      <div class="detached-title">
        <AppIcon
          :name="isPreset ? 'wand' : (item?.icon ?? 'brain')"
          :size="16"
        />
        <span>{{ title }}</span>
      </div>
      <div class="detached-actions">
        <button
          type="button"
          class="icon-button"
          data-action="pin"
          :title="pinLabel"
          :aria-label="pinLabel"
          :aria-pressed="pinned"
          @click="setPinned(windowKey, !pinned)"
        >
          <AppIcon name="pin" :size="16" />
        </button>
        <button
          type="button"
          class="icon-button"
          data-action="return"
          :title="sidebar('returnToMainWindow')"
          :aria-label="sidebar('returnToMainWindow')"
          @click="returnToMain(windowKey)"
        >
          <AppIcon name="panel-left" :size="16" />
        </button>
      </div>
    </template>
    <ToastHost />
    <ConfirmHost />
    <MarketplaceLoginDialog
      v-if="marketplaceLoginPromptOpen"
      @session-change="session = $event"
    />
    <div class="detached-feature" :data-window-key="windowKey">
      <DetachedChat
        v-if="feature === 'chat-assistant'"
        :catalog-snapshot="catalogSnapshot"
      />
      <WorkspaceFeatureModules
        v-else-if="module"
        :module="module"
        :left-collapsed="false"
        @retry-agent-team="settings.loadAgentTeamSettings"
        @create-agent-team="settings.createAgentTeam"
        @rename-agent-team="settings.renameAgentTeam"
        @delete-agent-team="settings.deleteAgentTeam"
        @duplicate-agent-team="settings.duplicateAgentTeam"
        @download-agent-team="settings.downloadAgentTeam"
        @install-agent-team="settings.installAgentTeam"
        @set-agent-team-enabled="settings.setAgentTeamEnabled"
        @save-agent-team="settings.saveAgentTeamSettings"
        @marketplace-session-change="session = $event"
        @agent-team-catalog-change="
          settingsStore.markLoaded('agentTeams', $event)
        "
        @refresh-catalog="refreshCatalog"
        @open-identity-book="
          requestMain({ type: 'openIdentityBook', value: $event })
        "
        @open-image-settings="requestMain({ type: 'openImageSettings' })"
        @open-body-text-settings="requestMain({ type: 'openBodyTextSettings' })"
        @create-identity-book="requestMain({ type: 'createIdentityBook' })"
        @open-decomposition-ref="
          requestMain({ type: 'openDecompositionRef', value: $event })
        "
        @open-decomposition-target="
          requestMain({ type: 'openDecompositionTarget', value: $event })
        "
        @open-material-group="
          requestMain({ type: 'openMaterialGroup', value: $event })
        "
        @open-material-entry="
          requestMain({ type: 'openMaterialEntry', value: $event })
        "
        @open-long-book="requestMain({ type: 'openLongBook', value: $event })"
        @open-material-pack="
          requestMain({ type: 'openMaterialPack', value: $event })
        "
        @ask-chat-assistant="
          requestMain({ type: 'askChatAssistant', value: $event })
        "
      />
    </div>
  </WindowFrame>
</template>
<style scoped>
.detached-feature,
.detached-feature > :deep(main) {
  height: 100%;
}
.detached-title,
.detached-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.detached-title {
  min-width: 0;
  font-size: 0.9rem;
  font-weight: 500;
}
.detached-title span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.detached-actions {
  gap: 4px;
  margin: 0 8px;
  -webkit-app-region: no-drag;
}
.detached-actions::after {
  content: "";
  width: 1px;
  height: 16px;
  margin-left: 4px;
  background: var(--theme-line);
}
[data-platform="darwin"] .detached-actions::after {
  display: none;
}
.detached-actions button[aria-pressed="true"] {
  background: var(--accent-soft);
  color: var(--accent);
}
</style>
