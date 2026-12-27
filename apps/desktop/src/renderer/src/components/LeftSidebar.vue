<script setup lang="ts">
import { bookIdentityRunning } from "../stores/bookIdentityActivity";
import type { SettingsTarget } from "./settingsCategories";
import { longMaterialPackRunning } from "../stores/longMaterialPackActivity";
import { createScopedTranslator } from "../i18n";
import { computed, onBeforeUnmount, provide, ref } from "vue";
import type {
  BookResourceDialogMode,
  CatalogResourceNodeActionPayload,
  CatalogLibraryEntryDragPayload,
  CreationTreeReorderPayload,
  DialogMode,
  LongBookResourceNodeActionPayload,
  LongTreeItemAction,
  ResourceSectionActionPayload,
  ResourceTreeNode,
  ResourceTreeSection
} from "../types/workspace";
import { configuredMoreFeatures } from "./sidebarMoreFeatures";
import type {
  MarketplaceSession,
  MoreFeaturesSettings
} from "@deepwrite/contracts";
import { createDefaultMoreFeaturesSettings } from "@deepwrite/contracts/renderer";
import AppIcon from "./AppIcon.vue";
import WorkspacePaneLayoutToggle from "./WorkspacePaneLayoutToggle.vue";
import { AcademicWorkspaceDialogs } from "./lazyAppComponents";
import {
  academicDialogTarget,
  useAcademicDialogHostClaim
} from "../stores/academicWorkspaceDialog";
import SidebarResourceList from "./SidebarResourceList.vue";
import SidebarProfileMenu from "./SidebarProfileMenu.vue";
import { createTransientScrollbarController } from "../utils/transientScrollbar";
import { useSidebarSelectionReveal } from "../composables/useSidebarSelectionReveal";
import { SIDEBAR_SELECTION_ACTIVE } from "../composables/sidebarSelectionContext";
import { createResourceTreeOwnerIndex } from "../utils/resourceTreeLookup";

const identityT = createScopedTranslator("extras.bookIdentity");
const packT = createScopedTranslator("extras.longMaterialPack");
const t = createScopedTranslator("components.leftSidebar");

const props = defineProps<{
  sections: ResourceTreeSection[];
  selectedId: string;
  longBookAnalysisRunning?: boolean;
  longBookDecompositionRunning?: boolean;
  shortBookAnalysisRunning?: boolean;
  revisionAnalysisRunning?: boolean;
  libraryEntryClipboardDomain?: "skill" | "material" | undefined;
  activePrimaryFeature:
    | PrimaryFeatureId
    | "chat-assistant"
    | "skill-marketplace"
    | "agent-team-marketplace"
    | "cloud-backup"
    | "device-sync"
    | "rank-radar"
    | "zhuque-detection"
    | undefined;
  marketplaceDisplayName?: string | undefined;
  marketplaceSignedIn?: boolean;
  longTreeActionsDisabled?: boolean;
  moreFeaturesSettings?: MoreFeaturesSettings;
}>();

const emit = defineEmits<{
  collapse: [];
  createBook: [];
  openDialog: [mode: DialogMode];
  openChatAssistant: [];
  openAgentTeams: [];
  openMarketplace: [];
  openAgentTeamMarketplace: [];
  openCloudBackup: [];
  openDeviceSync: [];
  openRankRadar: [];
  openZhuqueDetection: [];
  openDwPresetWorkbench: [];
  openSettings: [target?: SettingsTarget];
  marketplaceSessionChange: [session: MarketplaceSession];
  marketplaceSignedOut: [session: MarketplaceSession];
  selectResource: [node: ResourceTreeNode];
  bookAction: [mode: BookResourceDialogMode, node: ResourceTreeNode];
  exportBook: [node: ResourceTreeNode];
  longBookAction: [payload: LongBookResourceNodeActionPayload];
  resourceAction: [payload: ResourceSectionActionPayload];
  resourceNodeAction: [payload: CatalogResourceNodeActionPayload];
  moveLibraryEntry: [payload: CatalogLibraryEntryDragPayload];
  reorderCreationTreeNode: [payload: CreationTreeReorderPayload];
  createExpertSection: [node: ResourceTreeNode];
  createLongDraftSection: [node: ResourceTreeNode];
  longDraftSectionAction: [
    action: "move-up" | "move-down" | "delete",
    node: ResourceTreeNode
  ];
  createLongTreeItem: [node: ResourceTreeNode];
  longTreeItemAction: [action: LongTreeItemAction, node: ResourceTreeNode];
  deleteLongLedgerCommit: [node: ResourceTreeNode];
  removeExpertSection: [node: ResourceTreeNode];
  expertSectionAction: [
    action: "move-up" | "move-down",
    node: ResourceTreeNode
  ];
  createCharacterItem: [node: ResourceTreeNode];
  characterItemAction: [
    action: "rename" | "move-up" | "move-down" | "delete",
    node: ResourceTreeNode
  ];
}>();

const sidebarScrollbar = createTransientScrollbarController();
const ownsAcademicDialogHost = useAcademicDialogHostClaim();
const sidebarScroll = ref<HTMLElement | null>(null);
const activeMoreFeature = computed(() =>
  props.activePrimaryFeature === "agent-team-marketplace"
    ? "skill-marketplace"
    : props.activePrimaryFeature
);
const selectionActive = computed(
  () => props.activePrimaryFeature === undefined
);
provide(SIDEBAR_SELECTION_ACTIVE, selectionActive);
const sectionOwnerIndex = computed(() =>
  createResourceTreeOwnerIndex(props.sections)
);
const visibleSelectedId = computed(
  () =>
    sectionOwnerIndex.value.ownerIdByResourceId.get(props.selectedId) ??
    props.selectedId
);
const { revealSelection, preferCenteredReveal } = useSidebarSelectionReveal({
  selectedId: () => visibleSelectedId.value,
  sections: () => props.sections,
  hasResourceId: (id) => sectionOwnerIndex.value.nodeIds.has(id),
  selectionActive,
  scroller: sidebarScroll
});
defineExpose({ revealSelection, preferCenteredReveal });
function handleSidebarScroll(event: Event): void {
  const element = event.currentTarget;
  if (element instanceof HTMLElement) sidebarScrollbar.reveal(element);
}
onBeforeUnmount(() => sidebarScrollbar.dispose());
function openSettings(): void {
  emit("openSettings");
}

const newBookItem = {
  id: "create-book",
  get label() {
    return t("newBook");
  },
  icon: "plus",
  shortcut: "Ctrl N"
} as const;

type PrimaryFeatureId = DialogMode | "dw-preset-workbench" | "agent-teams";

const navItems: Array<{
  id: PrimaryFeatureId;
  label: string;
  icon: "directory" | "model" | "wand" | "message" | "brain";
}> = [
  {
    id: "dw-preset-workbench",
    get label() {
      return t("dwPresets");
    },
    icon: "wand"
  },
  {
    id: "agent-teams",
    get label() {
      return t("agentTeams");
    },
    icon: "brain"
  }
];

const moreExpanded = ref(false);
const visibleMoreFeatures = computed(() =>
  configuredMoreFeatures(
    props.moreFeaturesSettings ?? createDefaultMoreFeaturesSettings()
  )
    .filter(({ visible }) => visible)
    .map(({ feature }) => feature)
);

function activateMoreFeature(
  id:
    | "chat-assistant"
    | "long-book-analysis"
    | "long-book-decomposition"
    | "long-material-pack"
    | "revision-analysis"
    | "short-book-analysis"
    | "style-comparison"
    | "book-identity"
    | "skill-marketplace"
    | "agent-team-marketplace"
    | "cloud-backup"
    | "device-sync"
    | "rank-radar"
    | "zhuque-detection"
    | "dw-preset-workbench"
    | "runtime"
): void {
  if (id === "chat-assistant") {
    emit("openChatAssistant");
    return;
  }
  if (id === "revision-analysis") {
    emit("openDialog", "revision-analysis");
    return;
  }
  if (id === "book-identity") {
    emit("openDialog", "book-identity");
    return;
  }
  if (id === "style-comparison") {
    emit("openDialog", "style-comparison");
    return;
  }
  if (id === "short-book-analysis") {
    emit("openDialog", "short-book-analysis");
    return;
  }
  if (id === "long-book-analysis") {
    emit("openDialog", "long-book-analysis");
    return;
  }
  if (id === "long-book-decomposition") {
    emit("openDialog", "long-book-decomposition");
    return;
  }
  if (id === "long-material-pack") {
    emit("openDialog", "long-material-pack");
    return;
  }
  if (id === "skill-marketplace") {
    emit("openMarketplace");
    return;
  }
  if (id === "agent-team-marketplace") {
    emit("openAgentTeamMarketplace");
    return;
  }
  if (id === "device-sync") {
    emit("openDeviceSync");
    return;
  }
  if (id === "cloud-backup") {
    emit("openCloudBackup");
    return;
  }
  if (id === "rank-radar") {
    emit("openRankRadar");
    return;
  }
  if (id === "zhuque-detection") {
    emit("openZhuqueDetection");
    return;
  }
  openSettings();
}

function activateNav(id: "create-book" | PrimaryFeatureId): void {
  if (id === "create-book") {
    emit("createBook");
    return;
  }
  if (id === "dw-preset-workbench") {
    emit("openDwPresetWorkbench");
    return;
  }
  if (id === "agent-teams") {
    emit("openAgentTeams");
    return;
  }
  emit("openDialog", id);
}
</script>

<template>
  <aside
    class="left-sidebar"
    :aria-label="t('deepWriteNavigationAndResources')"
  >
    <header class="sidebar-brand-row">
      <button
        class="brand-button"
        type="button"
        :aria-label="t('deepWriteWorkspaceMenu')"
      >
        <span class="brand-mark"><AppIcon name="logo" :size="19" /></span>
        <span class="brand-name">DeepWrite</span>
      </button>
      <div class="sidebar-brand-actions">
        <WorkspacePaneLayoutToggle />
        <button
          class="icon-button"
          type="button"
          :aria-label="t('collapseSidebar')"
          :title="t('collapseSidebar')"
          @click="emit('collapse')"
        >
          <AppIcon name="panel-left" :size="18" />
        </button>
      </div>
    </header>

    <nav class="primary-nav new-book-nav" :aria-label="t('newBook')">
      <button
        class="nav-row"
        type="button"
        :data-nav-id="newBookItem.id"
        @click="activateNav(newBookItem.id)"
      >
        <AppIcon :name="newBookItem.icon" :size="17" />
        <span>{{ newBookItem.label }}</span>
        <kbd>{{ newBookItem.shortcut }}</kbd>
      </button>
    </nav>

    <div
      ref="sidebarScroll"
      class="sidebar-scroll transient-scrollbar"
      @scroll.passive="handleSidebarScroll"
    >
      <nav
        class="primary-nav scrollable-primary-nav"
        :aria-label="t('mainFeatures')"
      >
        <button
          v-for="item in navItems"
          :key="item.id"
          class="nav-row"
          :class="{ 'is-active': item.id === props.activePrimaryFeature }"
          type="button"
          :data-nav-id="item.id"
          :aria-current="
            item.id === props.activePrimaryFeature ? 'page' : undefined
          "
          @click="activateNav(item.id)"
        >
          <AppIcon :name="item.icon" :size="17" />
          <span>{{ item.label }}</span>
        </button>

        <button
          class="nav-row more-toggle"
          :class="{ 'is-expanded': moreExpanded }"
          type="button"
          data-nav-id="more"
          :aria-expanded="moreExpanded"
          aria-controls="more-feature-list"
          @click="moreExpanded = !moreExpanded"
        >
          <AppIcon name="more" :size="17" />
          <span>{{ t("moreFeatures") }}</span>
          <AppIcon class="more-toggle-chevron" name="chevron" :size="13" />
        </button>

        <div
          v-if="moreExpanded"
          id="more-feature-list"
          class="more-feature-list"
        >
          <button
            v-for="feature in visibleMoreFeatures"
            :key="feature.id"
            class="more-feature-row"
            :class="{ 'is-active': feature.id === activeMoreFeature }"
            type="button"
            :data-feature-id="feature.id"
            :title="feature.description"
            :aria-current="
              feature.id === activeMoreFeature ? 'page' : undefined
            "
            @click="activateMoreFeature(feature.id)"
          >
            <span class="more-feature-icon"
              ><AppIcon :name="feature.icon" :size="15"
            /></span>
            <span class="more-feature-copy">
              <strong>{{ feature.label }}</strong>
              <small>{{ feature.description }}</small>
            </span>
            <span
              v-if="
                (feature.id === 'revision-analysis' &&
                  props.revisionAnalysisRunning) ||
                (feature.id === 'short-book-analysis' &&
                  props.shortBookAnalysisRunning) ||
                (feature.id === 'long-book-analysis' &&
                  props.longBookAnalysisRunning) ||
                (feature.id === 'book-identity' && bookIdentityRunning) ||
                (feature.id === 'long-material-pack' &&
                  longMaterialPackRunning) ||
                (feature.id === 'long-book-decomposition' &&
                  props.longBookDecompositionRunning)
              "
              class="nav-background-status"
              :title="
                feature.id === 'book-identity'
                  ? identityT('backgroundRunning')
                  : feature.id === 'long-material-pack'
                    ? packT('backgroundRunning')
                    : feature.id === 'revision-analysis'
                      ? t('revisionAnalysisIsRunningInTheBackground')
                      : feature.id === 'short-book-analysis'
                        ? t('shortStoryAnalysisIsRunningInTheBackground')
                        : t('novelAnalysisIsRunningInTheBackground')
              "
            >
              <i aria-hidden="true" />{{ t("inBackground") }}
            </span>
          </button>
          <button
            class="more-feature-row"
            type="button"
            data-more-features-settings
            :aria-label="t('configureMoreFeatures')"
            :title="t('configureMoreFeatures')"
            @click="emit('openSettings', { category: 'more-features' })"
          >
            <span class="more-feature-icon"
              ><AppIcon name="more" :size="15"
            /></span>
            <span class="more-feature-copy">
              <strong>{{ t("enableMoreFeatures") }}</strong>
              <small>{{ t("enableMoreFeaturesDescription") }}</small>
            </span>
          </button>
        </div>
      </nav>

      <SidebarResourceList
        :sections="sections"
        :selected-id="visibleSelectedId"
        :long-tree-actions-disabled="longTreeActionsDisabled"
        :library-entry-clipboard-domain="libraryEntryClipboardDomain"
        @select-resource="emit('selectResource', $event)"
        @book-action="(mode, book) => emit('bookAction', mode, book)"
        @export-book="emit('exportBook', $event)"
        @long-book-action="emit('longBookAction', $event)"
        @resource-action="emit('resourceAction', $event)"
        @resource-node-action="emit('resourceNodeAction', $event)"
        @move-library-entry="emit('moveLibraryEntry', $event)"
        @reorder-creation-tree-node="emit('reorderCreationTreeNode', $event)"
        @create-expert-section="emit('createExpertSection', $event)"
        @create-long-draft-section="emit('createLongDraftSection', $event)"
        @long-draft-section-action="
          (action, sectionNode) =>
            emit('longDraftSectionAction', action, sectionNode)
        "
        @create-long-tree-item="emit('createLongTreeItem', $event)"
        @long-tree-item-action="
          (action, itemNode) => emit('longTreeItemAction', action, itemNode)
        "
        @delete-long-ledger-commit="emit('deleteLongLedgerCommit', $event)"
        @remove-expert-section="emit('removeExpertSection', $event)"
        @expert-section-action="
          (action, sectionNode) =>
            emit('expertSectionAction', action, sectionNode)
        "
        @create-character-item="emit('createCharacterItem', $event)"
        @character-item-action="
          (action, itemNode) => emit('characterItemAction', action, itemNode)
        "
      />
    </div>

    <SidebarProfileMenu
      :marketplace-display-name="marketplaceDisplayName"
      :marketplace-signed-in="marketplaceSignedIn"
      @open-settings="emit('openSettings')"
      @marketplace-session-change="emit('marketplaceSessionChange', $event)"
      @marketplace-signed-out="emit('marketplaceSignedOut', $event)"
    />
    <AcademicWorkspaceDialogs
      v-if="ownsAcademicDialogHost && academicDialogTarget"
    />
  </aside>
</template>
