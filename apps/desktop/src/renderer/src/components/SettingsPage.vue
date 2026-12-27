<script setup lang="ts">
import { createScopedTranslator } from "../i18n";
import { computed, defineAsyncComponent, ref, watch } from "vue";
import {
  type AppLanguage,
  type ContextCompactionSettings,
  type BodyTextFormats,
  type BodyTextFormatChange,
  type EditorToolbarSettings,
  type GeneralPermissionMode,
  type GeneralSettings,
  type LibraryAgentDomain,
  type LibraryAgentSettings,
  type LibraryAgentSettingsInput,
  type ModelConfigInput,
  type ModelSettings,
  type ModelSettingsInput,
  type ModelUsageDashboard,
  type ModelUsageQueryInput,
  type MoreFeaturesSettings,
  type SiteOfficialQuota,
  type SiteToolService,
  type TextViewMode,
  type WorkspacePaneLayout
} from "@deepwrite/contracts";
import AppIcon from "./AppIcon.vue";
import GeneralSettingsPanel from "./GeneralSettingsPanel.vue";
import {
  customModelTabs,
  externalProviderTabs,
  searchSettingsTarget,
  settingsSections as sections,
  type SettingsTarget
} from "./settingsCategories";
import ModelSettingsTabs from "./ModelSettingsTabs.vue";
import { useLayoutStore } from "../stores/layoutStore";
import type { ModelTestStateEntry } from "../utils/modelTestState";

const AppearanceSettingsPanel = defineAsyncComponent(
  () => import("./AppearanceSettingsPanel.vue")
);
const FreeModelsPanel = defineAsyncComponent(
  () => import("./FreeModelsPanel.vue")
);
const BodyTextSettingsPanel = defineAsyncComponent(
  () => import("./BodyTextSettingsPanel.vue")
);
const ConfigurationSettingsPanel = defineAsyncComponent(
  () => import("./ConfigurationSettingsPanel.vue")
);
const StorageSettingsPanel = defineAsyncComponent(
  () => import("./StorageSettingsPanel.vue")
);
const LibraryAgentSettingsPanel = defineAsyncComponent(
  () => import("./LibraryAgentSettingsPanel.vue")
);
const ModelSettingsFeature = defineAsyncComponent(
  () => import("./ModelSettingsFeature.vue")
);
const ModelAnnouncementNotice = defineAsyncComponent(
  () => import("./ModelAnnouncementNotice.vue")
);
const ModelUsagePanel = defineAsyncComponent(
  () => import("./ModelUsagePanel.vue")
);
const ShortAgentSettingsPanel = defineAsyncComponent(
  () => import("./ShortAgentSettingsPanel.vue")
);
const SiteOfficialModelsPanel = defineAsyncComponent(
  () => import("./SiteOfficialModelsPanel.vue")
);
const ImageModelSettingsPanel = defineAsyncComponent(
  () => import("./ImageModelSettingsPanel.vue")
);
const VoiceSettingsPanel = defineAsyncComponent(
  () => import("./VoiceSettingsPanel.vue")
);
const VoiceTtsSettingsSection = defineAsyncComponent(
  () => import("./VoiceTtsSettingsSection.vue")
);
const WebSearchSettingsPanel = defineAsyncComponent(
  () => import("./WebSearchSettingsPanel.vue")
);
const MoreFeaturesSettingsPanel = defineAsyncComponent(
  () => import("./MoreFeaturesSettingsPanel.vue")
);
const ExternalControlSettingsPanel = defineAsyncComponent(
  () => import("../extras/external-control/ExternalControlSettingsPanel.vue")
);
const ArchivedConversationsPanel = defineAsyncComponent(
  () => import("./ArchivedConversationsPanel.vue")
);
const LocalAgentSettingsPanel = defineAsyncComponent(
  () => import("./LocalAgentSettingsPanel.vue")
);
const AntigravitySettingsPanel = defineAsyncComponent(
  () => import("./AntigravitySettingsPanel.vue")
);
const VirtualDirectorySettingsPanel = defineAsyncComponent(
  () => import("./VirtualDirectorySettingsPanel.vue")
);

const t = createScopedTranslator("components.settingsPage");

const props = defineProps<{
  initialTarget: SettingsTarget;
  workspaceDirectoryPath: string | null;
  workspaceDirectoryLoading: boolean;
  permissionMode: GeneralPermissionMode;
  autoSaveEnabled: boolean;
  versionHistoryEnabled: boolean;
  language: AppLanguage;
  showContextUsage: boolean;
  textAttachmentMaxCharacters: number;
  contextCompaction: ContextCompactionSettings;
  showInMenuBar: boolean;
  taskNotification: boolean;
  externalControlEnabled: boolean;
  useNetworkProxy: boolean;
  workspacePaneLayout: WorkspacePaneLayout;
  defaultTextViewMode: TextViewMode;
  bodyTextFormats: BodyTextFormats;
  editorToolbar: EditorToolbarSettings;
  moreFeaturesSettings: MoreFeaturesSettings;
  modelUsageDashboard: ModelUsageDashboard | null;
  modelUsageLoading: boolean;
  modelSettings: ModelSettings | null;
  modelAlertMessages: readonly string[];
  modelLoading: boolean;
  modelSaving: boolean;
  freeModelsRefreshing: boolean;
  freeModelsSaving: boolean;
  siteOfficialModelsRefreshing: boolean;
  siteOfficialModelsSaving: boolean;
  siteOfficialQuota: SiteOfficialQuota | null;
  modelError: string | null;
  modelTestMessage: string | null;
  testingModelId: string | null;
  modelTestStates?: Readonly<Record<string, ModelTestStateEntry>>;
  libraryAgentSettings: LibraryAgentSettings | null;
  libraryAgentLoading: boolean;
  libraryAgentSaving: boolean;
  runtimeAvailable: boolean;
}>();

const emit = defineEmits<{
  back: [];
  chooseWorkspaceDirectory: [];
  resetWorkspaceDirectory: [];
  updatePermissionMode: [mode: GeneralPermissionMode];
  updateAutoSave: [enabled: boolean];
  updateVersionHistoryEnabled: [enabled: boolean];
  updateLanguage: [language: AppLanguage];
  updateShowContextUsage: [enabled: boolean];
  updateTextAttachmentMaxCharacters: [value: number];
  updateContextCompaction: [settings: ContextCompactionSettings];
  updateShowInMenuBar: [enabled: boolean];
  updateTaskNotification: [enabled: boolean];
  updateExternalControlEnabled: [enabled: boolean];
  updateExperimentalAntigravity: [enabled: boolean];
  updateExperimentalAntigravitySystemProxy: [enabled: boolean];
  updateDefaultExternalAgent: [
    selection: GeneralSettings["defaultExternalAgent"]
  ];
  updateUseNetworkProxy: [enabled: boolean];
  updateWorkspacePaneLayout: [layout: WorkspacePaneLayout];
  updateDefaultTextViewMode: [mode: TextViewMode];
  updateBodyTextFormat: [change: BodyTextFormatChange];
  updateEditorToolbar: [settings: EditorToolbarSettings];
  updateMoreFeatures: [settings: MoreFeaturesSettings];
  saveLibraryAgents: [settings: LibraryAgentSettingsInput];
  resetLibraryAgent: [domain: LibraryAgentDomain];
  loadModelUsage: [input?: ModelUsageQueryInput];
  loadModels: [];
  saveModels: [settings: ModelSettingsInput];
  testModel: [model: ModelConfigInput];
  cancelTestModel: [modelId: string];
  loadSiteOfficialModels: [];
  saveSiteOfficialToken: [apiKey: string];
  clearSiteOfficialToken: [];
  refreshSiteOfficialModels: [];
  setSiteOfficialModelEnabled: [modelId: string, enabled: boolean];
  refreshFreeModels: [];
  setFreeModelEnabled: [modelId: string, enabled: boolean];
}>();
const layout = useLayoutStore();
const initialOfficialSiteTab = ref<"models" | "agent">("models");
const activeCategory = ref<SettingsTarget["category"]>(
  props.initialTarget.category
);
const searchQuery = ref("");
const visibleSections = computed(() =>
  sections
    .map((section) => ({
      ...section,
      categories: section.categories.flatMap((category) => {
        const target = searchSettingsTarget(category, searchQuery.value);
        return target ? [{ ...category, target }] : [];
      })
    }))
    .filter((section) => section.categories.length)
);

const activeLabel = computed(() => {
  for (const section of sections) {
    const found = section.categories.find(
      (category) => category.id === activeCategory.value
    );
    if (found) return found.label;
  }
  return t("general");
});

const hasModelTabs = computed(
  () =>
    activeCategory.value === "custom-models" ||
    activeCategory.value === "external-providers"
);
function openToolSettings(service: SiteToolService) {
  selectCategory(
    service === "web"
      ? { category: "web-search" }
      : { category: "custom-models", tab: service }
  );
}

function selectCategory(target: SettingsTarget) {
  if (target.category === "external-providers" && target.tab)
    layout.externalProviderTab = target.tab;
  if (target.category === "custom-models" && target.tab)
    layout.customModelTab = target.tab;
  if (target.category === "site-official-models") {
    initialOfficialSiteTab.value = target.tab ?? "models";
    emit("loadSiteOfficialModels");
  }
  activeCategory.value = target.category;
}
function openOfficialModels() {
  selectCategory({ category: "site-official-models" });
}
watch(() => props.initialTarget, selectCategory, { immediate: true });
// Reloading on KeepAlive reactivation would replace an open model draft.
watch(
  activeCategory,
  (category) => {
    if (category === "custom-models") emit("loadModels");
  },
  { immediate: true }
);
</script>

<template>
  <div class="settings-page">
    <aside class="settings-sidebar">
      <button class="settings-back" type="button" @click="emit('back')">
        <AppIcon name="chevron" :size="14" />
        <span>{{ t("backToApp") }}</span>
      </button>

      <div class="settings-search">
        <AppIcon name="search" :size="14" />
        <input
          v-model="searchQuery"
          type="search"
          :placeholder="t('searchSettings')"
        />
      </div>

      <nav class="settings-nav" :aria-label="t('settingsCategories')">
        <div
          v-for="section in visibleSections"
          :key="section.id"
          class="settings-section"
        >
          <strong class="settings-section-label">{{ section.label }}</strong>
          <button
            v-for="category in section.categories"
            :key="category.id"
            class="settings-category"
            :class="{ 'is-active': activeCategory === category.id }"
            type="button"
            @click="selectCategory(category.target)"
          >
            <AppIcon v-if="category.icon" :name="category.icon" :size="15" />
            <span v-else class="settings-category-spacer" />
            <span>{{ category.label }}</span>
          </button>
        </div>
        <p v-if="!visibleSections.length" class="settings-search-empty">
          {{ t("noMatchingSettings") }}
        </p>
      </nav>
    </aside>

    <main class="settings-content">
      <div class="settings-content-inner">
        <h1
          v-if="activeCategory !== 'virtual-directory'"
          class="settings-title"
          :class="{ 'model-settings-title': hasModelTabs }"
        >
          {{ activeLabel }}
        </h1>

        <ModelAnnouncementNotice
          v-if="hasModelTabs"
          class="custom-models-notice"
          :messages="modelAlertMessages"
          @open-official-models="openOfficialModels"
        />

        <StorageSettingsPanel
          v-if="activeCategory === 'directory'"
          :workspace-directory-path="workspaceDirectoryPath"
          :workspace-directory-loading="workspaceDirectoryLoading"
          :runtime-available="runtimeAvailable"
          @choose-workspace-directory="emit('chooseWorkspaceDirectory')"
          @reset-workspace-directory="emit('resetWorkspaceDirectory')"
        />

        <ShortAgentSettingsPanel
          v-else-if="activeCategory === 'short-agents'"
          :runtime-available="runtimeAvailable"
        />

        <LibraryAgentSettingsPanel
          v-else-if="activeCategory === 'skill-library-agent'"
          domain="skill"
          :settings="libraryAgentSettings"
          :loading="libraryAgentLoading"
          :saving="libraryAgentSaving"
          :runtime-available="runtimeAvailable"
          @save="emit('saveLibraryAgents', $event)"
          @reset="emit('resetLibraryAgent', $event)"
        />

        <LibraryAgentSettingsPanel
          v-else-if="activeCategory === 'material-library-agent'"
          domain="material"
          :settings="libraryAgentSettings"
          :loading="libraryAgentLoading"
          :saving="libraryAgentSaving"
          :runtime-available="runtimeAvailable"
          @save="emit('saveLibraryAgents', $event)"
          @reset="emit('resetLibraryAgent', $event)"
        />

        <MoreFeaturesSettingsPanel
          v-else-if="activeCategory === 'more-features'"
          :settings="moreFeaturesSettings"
          @update="emit('updateMoreFeatures', $event)"
        />

        <ModelUsagePanel
          v-else-if="activeCategory === 'usage'"
          :dashboard="modelUsageDashboard"
          :loading="modelUsageLoading"
          :model-alert-messages="modelAlertMessages"
          @query="emit('loadModelUsage', $event)"
          @open-official-models="openOfficialModels"
        />

        <FreeModelsPanel
          v-else-if="activeCategory === 'free-models'"
          :settings="modelSettings"
          :refreshing="freeModelsRefreshing"
          :saving="freeModelsSaving"
          :testing-model-id="testingModelId"
          :model-test-states="modelTestStates ?? {}"
          :model-alert-messages="modelAlertMessages"
          @refresh="emit('refreshFreeModels')"
          @open-official-models="openOfficialModels"
          @test="emit('testModel', $event)"
          @cancel-test="emit('cancelTestModel', $event)"
          @set-model-enabled="
            emit('setFreeModelEnabled', $event.modelId, $event.enabled)
          "
        />

        <ModelSettingsTabs
          v-else-if="activeCategory === 'custom-models'"
          v-model="layout.customModelTab"
          :label="activeLabel"
          :tabs="customModelTabs"
        >
          <KeepAlive>
            <ModelSettingsFeature
              v-if="layout.customModelTab === 'llm'"
              model-scope="custom"
              embedded
              active
              :model-settings="modelSettings"
              :model-loading="modelLoading"
              :model-saving="modelSaving"
              :model-error="modelError"
              :model-test-message="modelTestMessage"
              :testing-model-id="testingModelId"
              :model-test-states="modelTestStates ?? {}"
              :model-alert-messages="modelAlertMessages"
              @open-official-models="openOfficialModels"
              @save-models="emit('saveModels', $event)"
              @test-model="emit('testModel', $event)"
              @cancel-test-model="emit('cancelTestModel', $event)"
            />
            <VoiceSettingsPanel
              v-else-if="layout.customModelTab === 'asr'"
              :runtime-available="runtimeAvailable"
            />
            <VoiceTtsSettingsSection
              v-else-if="layout.customModelTab === 'tts'"
              :runtime-available="runtimeAvailable"
            />
            <ImageModelSettingsPanel
              v-else
              :runtime-available="runtimeAvailable"
            />
          </KeepAlive>
        </ModelSettingsTabs>

        <SiteOfficialModelsPanel
          v-else-if="activeCategory === 'site-official-models'"
          :settings="modelSettings"
          :saving="siteOfficialModelsSaving"
          :refreshing="siteOfficialModelsRefreshing"
          :quota="siteOfficialQuota"
          :testing-model-id="testingModelId"
          :model-test-states="modelTestStates ?? {}"
          :initial-tab="initialOfficialSiteTab"
          @tool-settings="openToolSettings"
          @test="emit('testModel', $event)"
          @cancel-test="emit('cancelTestModel', $event)"
          @save-token="emit('saveSiteOfficialToken', $event)"
          @clear-token="emit('clearSiteOfficialToken')"
          @refresh="emit('refreshSiteOfficialModels')"
          @set-model-enabled="
            emit('setSiteOfficialModelEnabled', $event.modelId, $event.enabled)
          "
        />

        <template v-else-if="activeCategory === 'general'">
          <GeneralSettingsPanel
            :permission-mode="permissionMode"
            :auto-save-enabled="autoSaveEnabled"
            :version-history-enabled="versionHistoryEnabled"
            :language="language"
            :show-in-menu-bar="showInMenuBar"
            :task-notification="taskNotification"
            :use-network-proxy="useNetworkProxy"
            :workspace-pane-layout="workspacePaneLayout"
            @update-permission-mode="emit('updatePermissionMode', $event)"
            @update-auto-save="emit('updateAutoSave', $event)"
            @update-version-history-enabled="
              emit('updateVersionHistoryEnabled', $event)
            "
            @update-language="emit('updateLanguage', $event)"
            @update-show-in-menu-bar="emit('updateShowInMenuBar', $event)"
            @update-task-notification="emit('updateTaskNotification', $event)"
            @update-use-network-proxy="emit('updateUseNetworkProxy', $event)"
            @update-workspace-pane-layout="
              emit('updateWorkspacePaneLayout', $event)
            "
          />
        </template>

        <BodyTextSettingsPanel
          v-else-if="activeCategory === 'body-text'"
          :default-text-view-mode="defaultTextViewMode"
          :body-text-formats="bodyTextFormats"
          :editor-toolbar="editorToolbar"
          @update-default-text-view-mode="
            emit('updateDefaultTextViewMode', $event)
          "
          @update-body-text-format="emit('updateBodyTextFormat', $event)"
          @update-editor-toolbar="emit('updateEditorToolbar', $event)"
        />

        <ConfigurationSettingsPanel
          v-else-if="activeCategory === 'configuration'"
          :show-context-usage="showContextUsage"
          :text-attachment-max-characters="textAttachmentMaxCharacters"
          :context-compaction="contextCompaction"
          :model-settings="modelSettings"
          @update-show-context-usage="emit('updateShowContextUsage', $event)"
          @update-text-attachment-max-characters="
            emit('updateTextAttachmentMaxCharacters', $event)
          "
          @update-context-compaction="emit('updateContextCompaction', $event)"
        />

        <AppearanceSettingsPanel v-else-if="activeCategory === 'appearance'" />

        <ArchivedConversationsPanel
          v-else-if="activeCategory === 'archived-conversations'"
        />

        <WebSearchSettingsPanel v-else-if="activeCategory === 'web-search'" />
        <ExternalControlSettingsPanel
          v-else-if="activeCategory === 'external-control'"
          :external-control-enabled="externalControlEnabled"
          @update-external-control-enabled="
            emit('updateExternalControlEnabled', $event)
          "
        />

        <ModelSettingsTabs
          v-else-if="activeCategory === 'external-providers'"
          v-model="layout.externalProviderTab"
          :label="activeLabel"
          :tabs="externalProviderTabs"
        >
          <KeepAlive>
            <AntigravitySettingsPanel
              v-if="layout.externalProviderTab === 'antigravity'"
              @update-enabled="emit('updateExperimentalAntigravity', $event)"
              @update-use-system-proxy="
                emit('updateExperimentalAntigravitySystemProxy', $event)
              "
              @update-default-agent="emit('updateDefaultExternalAgent', $event)"
            />
            <LocalAgentSettingsPanel
              v-else
              :key="layout.externalProviderTab"
              :provider="layout.externalProviderTab"
              @update-default-agent="emit('updateDefaultExternalAgent', $event)"
            />
          </KeepAlive>
        </ModelSettingsTabs>

        <VirtualDirectorySettingsPanel
          v-else-if="activeCategory === 'virtual-directory'"
          @open-trash="selectCategory({ category: 'external-control' })"
        />

        <section v-else class="settings-group">
          <div class="settings-card">
            <p class="settings-placeholder">
              {{
                t("settingsAreNotConfiguredMessage", {
                  arg0: activeLabel ?? ""
                })
              }}
            </p>
          </div>
        </section>
      </div>
    </main>
  </div>
</template>

<style scoped src="./settings-page.css"></style>
