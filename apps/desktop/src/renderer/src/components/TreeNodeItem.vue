<script setup lang="ts">
import {
  overview as directoryState,
  directoryActionKey
} from "../stores/virtualDirectoryStore";
import { tones, type DirectoryAction } from "./virtualDirectoryLabels";
import { graphTreeKey } from "../utils/workGraphView";
import type { WorkGraphKind } from "@deepwrite/contracts/renderer";
import LibraryEntryOrganizationMenu from "./LibraryEntryOrganizationMenu.vue";
import { createScopedTranslator } from "../i18n";
import {
  computed,
  defineAsyncComponent,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref
} from "vue";
import type {
  BookResourceDialogMode,
  CatalogResourceNodeAction,
  CatalogResourceNodeActionPayload,
  CatalogLibraryEntryDragPayload,
  LongBookResourceNodeAction,
  LongBookResourceNodeActionPayload,
  LongTreeItemAction,
  ResourceDomain,
  ResourceTreeNode
} from "../types/workspace";
import AppIcon from "./AppIcon.vue";
import { createLongTreeItemBoundaries } from "../utils/longTreeItemBoundaries";
import BookActionMenu from "./BookActionMenu.vue";
import LibraryGroupActionMenu from "./LibraryGroupActionMenu.vue";
import { useTreeNodeDisclosure } from "../composables/useTreeNodeDisclosure";
import {
  SIDEBAR_SELECTION_ACTIVE,
  SIDEBAR_TREE_SELECTION
} from "../composables/sidebarSelectionContext";
import { isPinnableCatalogNode } from "../utils/pinnedResources";
import {
  mysteryWorkspaceNavigation,
  openMysteryWorkspaceDialog
} from "../stores/mysteryWorkspaceNavigation";

import { registerTreeNodeActionListeners } from "../utils/treeNodeActionListeners";

const AcademicTreeNodeMenuItems = defineAsyncComponent(
  () => import("./academic/AcademicTreeNodeMenuItems.vue")
);
const MysteryTreeNodeMenuItems = defineAsyncComponent(
  () => import("../features/mystery/MysteryTreeNodeMenuItems.vue")
);
const MysteryUnavailableRemoval = defineAsyncComponent(
  () => import("../features/mystery/MysteryUnavailableRemoval.vue")
);

const t = createScopedTranslator("components.treeNodeItem");

defineOptions({ name: "TreeNodeItem" });

const props = defineProps<{
  node: ResourceTreeNode;
  depth: number;
  selectedId?: string | undefined;
  pinnable?: boolean;
  pinned?: boolean;
  pinnedIds?: string[] | undefined;
  resourceDomain?: ResourceDomain | undefined;
  libraryEntryClipboardDomain?: "skill" | "material" | undefined;
  creationBookDraggable?: boolean;
  expertSectionMoveUpDisabled?: boolean;
  expertSectionMoveDownDisabled?: boolean;
  longDraftSectionMoveUpDisabled?: boolean;
  longDraftSectionMoveDownDisabled?: boolean;
  longTreeItemMoveUpDisabled?: boolean;
  longTreeItemMoveDownDisabled?: boolean;
  longTreeActionsDisabled?: boolean;
}>();

const emit = defineEmits<{
  select: [node: ResourceTreeNode];
  togglePin: [node: ResourceTreeNode];
  bookAction: [mode: BookResourceDialogMode, node: ResourceTreeNode];
  exportBook: [node: ResourceTreeNode];
  longBookAction: [payload: LongBookResourceNodeActionPayload];
  resourceNodeAction: [payload: CatalogResourceNodeActionPayload];
  moveLibraryEntry: [payload: CatalogLibraryEntryDragPayload];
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

const EMPTY_LONG_TREE_ITEM_BOUNDARIES: ReadonlyMap<
  string,
  { first: boolean; last: boolean }
> = new Map();

const injectedSelection = inject(SIDEBAR_TREE_SELECTION, undefined);
const effectiveSelectedId = (): string =>
  props.selectedId ?? injectedSelection?.selectedId.value ?? "";
const isSelected = computed(() => effectiveSelectedId() === props.node.id);

const { open } = useTreeNodeDisclosure(() => props.node, effectiveSelectedId, {
  selectionActive: inject(SIDEBAR_SELECTION_ACTIVE, ref(true)),
  treeSelection: props.selectedId === undefined ? injectedSelection : undefined
});
const ACTION_MENU_GAP = 3;
const ACTION_MENU_EDGE_GAP = 8;
const actionMenuOpen = ref(false);
const organizationDialogOpen = ref(false);
const actionArea = ref<HTMLElement | null>(null);
const actionMenu = ref<HTMLElement | null>(null);
const actionMenuOpensUpward = ref(false);
let unregisterTreeNodeActionListeners: (() => void) | undefined;

const treeGraphs = inject(graphTreeKey, null);
function openGraphs(kind?: WorkGraphKind) {
  actionMenuOpen.value = false;
  treeGraphs?.(props.node, kind);
}
const graphActions = computed(() => {
  const n = props.node;
  const actions: {
    label:
      | "characterGraph"
      | "factionGraph"
      | "locateGraph"
      | "worldMap"
      | "sceneMap"
      | "workGraphs";
    kind?: WorkGraphKind;
  }[] = [];
  if (
    !treeGraphs ||
    props.resourceDomain !== "creation" ||
    n.unavailable ||
    n.missing
  )
    return actions;
  if (n.workspaceType === "long") {
    if (n.longTreeItem?.kind === "character")
      actions.push({ label: "locateGraph", kind: "character_relation" });
    else if (
      n.longWorkspaceSelection?.key === "character-overview" ||
      n.longWorkspaceSelection?.key === "root:character_design"
    )
      actions.push({ label: "characterGraph", kind: "character_relation" });
    else if (n.longWorldbuildingCategoryId === "world_factions")
      actions.push({ label: "factionGraph", kind: "faction_relation" });
    else if (n.longWorldbuildingCategoryId === "world_geography")
      actions.push({ label: "worldMap", kind: "world_map" });
  } else if (n.workspaceType === "script" || n.workspaceType === "short") {
    if (n.characterItemId)
      actions.push({ label: "locateGraph", kind: "character_relation" });
    else if (n.stageCategoryId === "character_design")
      actions.push(
        { label: "characterGraph", kind: "character_relation" },
        { label: "workGraphs" }
      );
    else if (n.stageCategoryId === "worldbuilding")
      actions.push(
        { label: "factionGraph", kind: "faction_relation" },
        {
          label: n.workspaceType === "script" ? "sceneMap" : "worldMap",
          kind: "world_map"
        }
      );
  }
  return actions;
});
const nodeMeta = computed(() => {
  const node = props.node;
  const domain = props.resourceDomain;
  const isCreation = domain === "creation";
  const libraryDomain: "skill" | "material" | undefined =
    domain === "skill" || domain === "material" ? domain : undefined;
  const isLong = isCreation && node.workspaceType === "long";
  const hasLibraryAction =
    libraryDomain !== undefined &&
    ((node.catalogNodeType === "library" && !node.missing) ||
      (node.catalogNodeType === "document" && Boolean(node.catalogEntryId)));
  const hasGroupAction =
    libraryDomain !== undefined &&
    node.catalogNodeType === "group" &&
    Boolean(node.groupId);
  const hasBookAction = isCreation && node.catalogNodeType === "book";
  const hasLongBookAction =
    isLong && node.catalogNodeType === "long-book" && Boolean(node.longBookId);
  const hasMysteryBookAction =
    isCreation && node.catalogNodeType === "mystery-book";
  const hasUnifiedBookMenu =
    hasBookAction || hasLongBookAction || hasMysteryBookAction;
  const isExpertDraftParent =
    isCreation &&
    node.stageCategoryId === "draft" &&
    !node.expertSectionId &&
    !node.academicCollection;
  const isAcademicCardsCollection =
    isCreation && node.academicCollection?.kind === "reference-cards";
  const isAcademicManuscriptRoot =
    isCreation && node.academicCollection?.kind === "manuscript-root";
  const isAcademicChapter = isCreation && Boolean(node.academicChapterItem);
  const isAcademicCard = isCreation && Boolean(node.academicCardItem);
  const isAcademicSection = isCreation && Boolean(node.academicSectionItem);
  const isAcademicMenu =
    isAcademicCardsCollection ||
    isAcademicManuscriptRoot ||
    isAcademicChapter ||
    isAcademicCard ||
    isAcademicSection;
  const isLongDraftVolume = isLong && Boolean(node.longDraftVolumeId);
  const isLongDraftSection =
    isLong &&
    node.longWorkspaceSelection?.root === "draft" &&
    Boolean(node.longWorkspaceSelection?.chapterCardId);
  const isLongTreeCollection = isLong && Boolean(node.longTreeCollection);
  const isLongTreeItem = isLong && Boolean(node.longTreeItem);
  const isLongLedgerCommit = isLong && Boolean(node.longLedgerCommit);
  const isExpertDraftSection =
    isCreation && Boolean(node.expertSectionId) && !node.academicSectionItem;
  const isCharacterDirectory = isCreation && node.characterDirectory === true;
  const isCharacterItem = isCreation && Boolean(node.characterItemId);
  const hasActionMenu =
    graphActions.value.length > 0 ||
    Boolean(props.pinnable) ||
    hasLibraryAction ||
    hasGroupAction ||
    hasUnifiedBookMenu ||
    (isCreation && Boolean(node.mysteryItem)) ||
    isAcademicMenu ||
    isLongLedgerCommit ||
    isLongTreeItem ||
    isLongDraftSection ||
    isExpertDraftSection ||
    isCharacterItem;
  const hasNodeAction =
    hasActionMenu ||
    Boolean(node.mysteryCollection) ||
    isLongTreeCollection ||
    isLongDraftVolume ||
    isExpertDraftParent ||
    isCharacterDirectory;
  const canDragLibraryEntry =
    libraryDomain !== undefined &&
    node.catalogNodeType === "document" &&
    Boolean(node.libraryId && node.catalogEntryId) &&
    !node.readOnly &&
    !node.unavailable;
  return {
    libraryDomain,
    hasLongBookAction,
    hasMysteryBookAction,
    hasUnifiedBookMenu,
    isExpertDraftParent,
    isAcademicMenu,
    isLongDraftVolume,
    isLongDraftSection,
    isLongTreeCollection,
    isLongTreeItem,
    isLongLedgerCommit,
    isExpertDraftSection,
    isCharacterDirectory,
    isCharacterItem,
    hasActionMenu,
    hasNodeAction,
    canDragLibraryEntry
  };
});

const mysteryBusy = computed(() => {
  if (!nodeMeta.value.hasMysteryBookAction) return false;
  const port = mysteryWorkspaceNavigation.value;
  return !port || port.bookId() !== props.node.mysteryBookId || port.busy();
});
const mysteryRemovalOpen = ref(false);
const dragPayload = ref<{
  domain: "skill" | "material";
  sourceLibraryId: string;
  entryId: string;
} | null>(null);
const isDropTarget = ref(false);
const draftUnitLabel = computed(() =>
  props.node.workspaceType === "script" ? t("episode") : t("section")
);
const longTreeItemBoundaries = computed(() =>
  props.node.children?.length
    ? createLongTreeItemBoundaries(props.node.children)
    : EMPTY_LONG_TREE_ITEM_BOUNDARIES
);

function activate(): void {
  if (
    props.node.unavailable &&
    (props.node.catalogNodeType === "long-book" ||
      props.node.catalogNodeType === "mystery-book")
  ) {
    return;
  }
  if (props.node.children?.length) {
    open.value = !open.value;
    if (props.node.selectableBranch) {
      emit("select", props.node);
    }
    return;
  }
  emit("select", props.node);
}

function togglePin(): void {
  actionMenuOpen.value = false;
  emit("togglePin", props.node);
}

function updateActionMenuPlacement(): void {
  const area = actionArea.value;
  const menu = actionMenu.value;
  if (!actionMenuOpen.value || !area || !menu) return;

  const scrollContainer = area.closest<HTMLElement>(".sidebar-scroll");
  const viewportHeight =
    document.documentElement.clientHeight || window.innerHeight;
  const scrollBounds = scrollContainer?.getBoundingClientRect();
  const boundaryTop =
    Math.max(scrollBounds?.top ?? 0, 0) + ACTION_MENU_EDGE_GAP;
  const boundaryBottom =
    Math.min(scrollBounds?.bottom ?? viewportHeight, viewportHeight) -
    ACTION_MENU_EDGE_GAP;
  const areaBounds = area.getBoundingClientRect();
  const menuHeight = menu.getBoundingClientRect().height;
  const availableBelow = boundaryBottom - areaBounds.bottom - ACTION_MENU_GAP;
  const availableAbove = areaBounds.top - boundaryTop - ACTION_MENU_GAP;

  actionMenuOpensUpward.value =
    menuHeight > availableBelow && availableAbove > availableBelow;
}

const runDirectory = inject(directoryActionKey, undefined);
const directoryId = computed(
  () => props.node.longBookId ?? props.node.mysteryBookId ?? props.node.id
);
const mapping = computed(() =>
  directoryState.value?.enabled && nodeMeta.value.hasUnifiedBookMenu
    ? directoryState.value.mappedBooks.find(
        (b) => b.bookId === directoryId.value
      )
    : undefined
);
function contextMenu(event: MouseEvent) {
  if (directoryState.value?.enabled && nodeMeta.value.hasUnifiedBookMenu) {
    event.preventDefault();
    if (!actionMenuOpen.value) toggleActionMenu();
  }
}
function onDirectory(action: DirectoryAction) {
  actionMenuOpen.value = false;
  void runDirectory?.(directoryId.value, action);
}
function toggleActionMenu(): void {
  const willOpen = !actionMenuOpen.value;
  if (
    willOpen &&
    !props.node.unavailable &&
    props.node.catalogNodeType === "mystery-book"
  )
    emit("select", props.node);
  if (willOpen) actionMenuOpensUpward.value = false;
  actionMenuOpen.value = willOpen;
  if (willOpen) void nextTick(updateActionMenuPlacement);
}

function createMysteryItem(): void {
  const { mysteryBookId, mysteryCollection } = props.node;
  if (mysteryBookId && mysteryCollection) {
    openMysteryWorkspaceDialog(mysteryBookId, {
      kind: "createStructure",
      targetKind: mysteryCollection
    });
  }
}

function activateBookAction(action: LongBookResourceNodeAction): void {
  if (action === "sync-legacy" || action === "resolve-conflicts") return;
  actionArea.value?.querySelector("button")?.focus({ preventScroll: true });
  actionMenuOpen.value = false;
  const node = props.node;
  if (nodeMeta.value.hasMysteryBookAction && node.mysteryBookId) {
    if (node.unavailable || node.missing) {
      mysteryRemovalOpen.value = true;
    } else if (action === "duplicate") {
      void mysteryWorkspaceNavigation.value?.duplicateBook();
    } else {
      openMysteryWorkspaceDialog(node.mysteryBookId, { kind: action });
    }
  } else if (nodeMeta.value.hasLongBookAction) {
    emit("longBookAction", {
      action,
      node: node as LongBookResourceNodeActionPayload["node"]
    });
  } else if (action === "export") {
    emit("exportBook", node);
  } else {
    emit("bookAction", action === "unregister" ? "remove" : action, node);
  }
}

function activateResourceNodeAction(action: CatalogResourceNodeAction): void {
  const domain = nodeMeta.value.libraryDomain;
  if (!domain) return;
  if (action === "export-library" || action === "export-group") {
    actionArea.value?.querySelector("button")?.focus({ preventScroll: true });
  }
  actionMenuOpen.value = false;
  emit("resourceNodeAction", { domain, action, node: props.node });
}

function startLibraryEntryDrag(event: DragEvent): void {
  const domain = nodeMeta.value.libraryDomain;
  if (!domain || !props.node.libraryId || !props.node.catalogEntryId) return;
  dragPayload.value = {
    domain,
    sourceLibraryId: props.node.libraryId,
    entryId: props.node.catalogEntryId
  };
  event.dataTransfer?.setData(
    "application/x-deepwrite-library-entry",
    JSON.stringify(dragPayload.value)
  );
  event.dataTransfer?.setData(
    `application/x-deepwrite-library-entry-${domain}`,
    "1"
  );
  if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
}

function readLibraryEntryDrag(event: DragEvent): {
  domain: "skill" | "material";
  sourceLibraryId: string;
  entryId: string;
} | null {
  try {
    const value = JSON.parse(
      event.dataTransfer?.getData("application/x-deepwrite-library-entry") ?? ""
    ) as typeof dragPayload.value;
    return value &&
      value.domain === nodeMeta.value.libraryDomain &&
      value.sourceLibraryId &&
      value.entryId
      ? value
      : null;
  } catch {
    return null;
  }
}

function handleLibraryEntryDragOver(event: DragEvent): void {
  const source = readLibraryEntryDrag(event);
  const domain = nodeMeta.value.libraryDomain;
  const targetLibraryId =
    props.node.catalogNodeType === "library"
      ? props.node.libraryId
      : props.node.catalogNodeType === "document"
        ? props.node.libraryId
        : undefined;
  const matchingDragType = domain
    ? Array.from(event.dataTransfer?.types ?? []).includes(
        `application/x-deepwrite-library-entry-${domain}`
      )
    : false;
  if (
    (!source && !matchingDragType) ||
    !domain ||
    !targetLibraryId ||
    props.node.readOnly ||
    props.node.unavailable
  )
    return;
  event.preventDefault();
  isDropTarget.value = true;
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
}

function clearLibraryEntryDropTarget(): void {
  isDropTarget.value = false;
}

function dropLibraryEntry(event: DragEvent): void {
  const source = readLibraryEntryDrag(event);
  const domain = nodeMeta.value.libraryDomain;
  const targetLibraryId =
    props.node.catalogNodeType === "library"
      ? props.node.libraryId
      : props.node.catalogNodeType === "document"
        ? props.node.libraryId
        : undefined;
  isDropTarget.value = false;
  if (
    !source ||
    !domain ||
    !targetLibraryId ||
    props.node.readOnly ||
    props.node.unavailable
  )
    return;
  event.preventDefault();
  const beforeEntryId =
    props.node.catalogNodeType === "document"
      ? props.node.catalogEntryId
      : undefined;
  if (
    source.sourceLibraryId === targetLibraryId &&
    source.entryId === beforeEntryId
  )
    return;
  emit("moveLibraryEntry", {
    domain,
    sourceLibraryId: source.sourceLibraryId,
    entryId: source.entryId,
    targetLibraryId,
    ...(beforeEntryId ? { beforeEntryId } : {})
  });
}

function createExpertSection(): void {
  emit("select", props.node);
  emit("createExpertSection", props.node);
}

function createLongDraftSection(): void {
  emit("select", props.node);
  emit("createLongDraftSection", props.node);
}

function longDraftSectionAction(
  action: "move-up" | "move-down" | "delete"
): void {
  actionMenuOpen.value = false;
  emit("select", props.node);
  emit("longDraftSectionAction", action, props.node);
}

function createLongTreeItem(): void {
  emit("createLongTreeItem", props.node);
}

function longTreeItemAction(action: LongTreeItemAction): void {
  actionMenuOpen.value = false;
  emit("longTreeItemAction", action, props.node);
}

function deleteLongLedgerCommit(): void {
  actionMenuOpen.value = false;
  emit("deleteLongLedgerCommit", props.node);
}

function removeExpertSection(): void {
  actionMenuOpen.value = false;
  emit("select", props.node);
  emit("removeExpertSection", props.node);
}

function expertSectionAction(action: "move-up" | "move-down"): void {
  actionMenuOpen.value = false;
  emit("select", props.node);
  emit("expertSectionAction", action, props.node);
}

function createCharacterItem(): void {
  emit("select", props.node);
  emit("createCharacterItem", props.node);
}

function characterItemAction(
  action: "rename" | "move-up" | "move-down" | "delete"
): void {
  actionMenuOpen.value = false;
  emit("select", props.node);
  emit("characterItemAction", action, props.node);
}

onMounted(() => {
  if (!nodeMeta.value.hasActionMenu) {
    return;
  }
  unregisterTreeNodeActionListeners = registerTreeNodeActionListeners({
    containsTarget: (target) =>
      organizationDialogOpen.value ||
      Boolean(actionArea.value?.contains(target as Node)),
    close: () => {
      if (!organizationDialogOpen.value) actionMenuOpen.value = false;
    },
    updatePlacement: updateActionMenuPlacement
  });
});

onBeforeUnmount(() => {
  unregisterTreeNodeActionListeners?.();
  unregisterTreeNodeActionListeners = undefined;
});
</script>

<template>
  <li class="tree-node">
    <button
      class="tree-row"
      :class="{
        'is-selected': isSelected,
        'is-muted': node.muted,
        'has-node-action': nodeMeta.hasNodeAction,
        'is-library-entry-drop-target': isDropTarget
      }"
      :style="{ '--tree-depth': depth }"
      :data-tree-depth="depth"
      type="button"
      :title="
        node.categoryTag ? `${node.label} · ${node.categoryTag}` : node.label
      "
      :data-resource-id="node.id"
      :aria-expanded="node.children?.length ? open : undefined"
      :aria-label="
        t('treeItemLabel', {
          action: node.children?.length
            ? `${node.selectableBranch ? t('selectAnd') : ''}${open ? t('collapse') : t('expand')}`
            : '',
          name: node.label,
          category: node.categoryTag ? ` · ${node.categoryTag}` : ''
        })
      "
      :draggable="nodeMeta.canDragLibraryEntry || creationBookDraggable"
      @click="activate"
      @contextmenu="contextMenu"
      @dragstart="startLibraryEntryDrag"
      @dragover="handleLibraryEntryDragOver"
      @dragleave="clearLibraryEntryDropTarget"
      @drop="dropLibraryEntry"
    >
      <AppIcon
        :name="node.icon ?? (node.children?.length ? 'folder' : 'file')"
        :size="15"
      />
      <span class="tree-label">{{ node.label }}</span>
      <span
        v-if="mapping"
        class="tree-vdir-dot"
        :data-tone="tones[mapping.status]"
        :title="mapping.fullPath"
      />
      <span v-if="node.categoryTag" class="tree-category-tag">{{
        node.categoryTag
      }}</span>
      <span v-if="node.badge" class="tree-badge">
        {{ node.badge }}
      </span>
      <span
        v-if="node.children?.length"
        class="tree-chevron"
        :class="{ 'is-open': open }"
      >
        <AppIcon name="chevron" :size="13" />
      </span>
    </button>

    <div
      v-if="
        !graphActions.length &&
        (node.mysteryCollection ||
          nodeMeta.isLongTreeCollection ||
          nodeMeta.isLongDraftVolume ||
          nodeMeta.isExpertDraftParent ||
          nodeMeta.isCharacterDirectory)
      "
      class="tree-node-action-area"
    >
      <button
        class="tree-node-action"
        type="button"
        :disabled="nodeMeta.isLongTreeCollection && longTreeActionsDisabled"
        :aria-label="
          node.mysteryCollection
            ? t('addEntryToValue', { arg0: node.label })
            : nodeMeta.isCharacterDirectory
              ? t('newCharacterEntry')
              : nodeMeta.isLongTreeCollection
                ? t('addEntryToValue', {
                    arg0: node.label
                  })
                : nodeMeta.isLongDraftVolume
                  ? t('addSectionToValue', {
                      arg0: node.label
                    })
                  : t('addValueAtTheEndOfValue', {
                      arg0: node.label,
                      arg1: draftUnitLabel
                    })
        "
        :title="
          node.mysteryCollection
            ? t('addEntry')
            : nodeMeta.isCharacterDirectory
              ? t('newCharacterEntry')
              : nodeMeta.isLongTreeCollection
                ? t('addEntry')
                : nodeMeta.isLongDraftVolume
                  ? t('addSection')
                  : t('newValue', {
                      arg0: draftUnitLabel
                    })
        "
        @click.stop="
          node.mysteryCollection
            ? createMysteryItem()
            : nodeMeta.isCharacterDirectory
              ? createCharacterItem()
              : nodeMeta.isLongTreeCollection
                ? createLongTreeItem()
                : nodeMeta.isLongDraftVolume
                  ? createLongDraftSection()
                  : createExpertSection()
        "
      >
        <AppIcon name="plus" :size="16" />
      </button>
    </div>

    <div
      v-else-if="nodeMeta.hasActionMenu"
      ref="actionArea"
      class="tree-node-action-area"
      :class="{ 'is-menu-open': actionMenuOpen }"
    >
      <button
        class="tree-node-action"
        :class="{ 'is-active': actionMenuOpen }"
        type="button"
        :disabled="nodeMeta.isLongTreeItem && longTreeActionsDisabled"
        :aria-label="t('moreActionsForValue', { arg0: node.label })"
        :aria-expanded="actionMenuOpen"
        aria-haspopup="menu"
        @click.stop="toggleActionMenu"
      >
        <AppIcon name="more" :size="16" />
      </button>

      <div
        v-if="actionMenuOpen"
        ref="actionMenu"
        class="tree-node-action-menu"
        :class="{ 'opens-upward': actionMenuOpensUpward }"
        role="menu"
      >
        <button
          v-if="pinnable && !nodeMeta.hasUnifiedBookMenu"
          class="tree-node-action-menu-item"
          type="button"
          role="menuitem"
          @click.stop="togglePin"
        >
          <AppIcon name="pin" :size="16" />
          <span>{{ pinned ? t("unpin") : t("pinned") }}</span>
        </button>
        <button
          v-if="
            graphActions.length &&
            (nodeMeta.isCharacterDirectory || nodeMeta.isLongTreeCollection)
          "
          role="menuitem"
          type="button"
          class="tree-node-action-menu-item"
          :disabled="nodeMeta.isLongTreeCollection && longTreeActionsDisabled"
          @click.stop="
            actionMenuOpen = false;
            nodeMeta.isCharacterDirectory
              ? createCharacterItem()
              : createLongTreeItem();
          "
        >
          <AppIcon name="plus" :size="16" />{{
            t(nodeMeta.isCharacterDirectory ? "newCharacterEntry" : "addEntry")
          }}
        </button>
        <button
          v-for="action in graphActions"
          :key="action.label"
          role="menuitem"
          type="button"
          class="tree-node-action-menu-item"
          @click.stop="openGraphs(action.kind)"
        >
          <AppIcon name="graph" :size="16" />{{ t(action.label) }}
        </button>
        <template v-if="nodeMeta.isLongLedgerCommit">
          <button
            class="tree-node-action-menu-item is-danger"
            type="button"
            role="menuitem"
            :disabled="
              longTreeActionsDisabled || !node.longLedgerCommit?.deletable
            "
            :title="
              node.longLedgerCommit?.deletable
                ? t('deleteTheLastCommitRecord')
                : t('deleteTheLastCommitRecordFirst')
            "
            @click.stop="deleteLongLedgerCommit"
          >
            <AppIcon name="trash" :size="16" />
            <span>{{
              node.longLedgerCommit?.deletable
                ? t("deleteRecord")
                : t("deleteRecordDeleteTheLastOneFirst")
            }}</span>
          </button>
        </template>
        <template v-else-if="nodeMeta.isLongTreeItem">
          <button
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            :disabled="longTreeActionsDisabled || longTreeItemMoveUpDisabled"
            @click.stop="longTreeItemAction('move-up')"
          >
            <span>↑</span><span>{{ t("moveUp") }}</span>
          </button>
          <button
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            :disabled="longTreeActionsDisabled || longTreeItemMoveDownDisabled"
            @click.stop="longTreeItemAction('move-down')"
          >
            <span>↓</span><span>{{ t("moveDown") }}</span>
          </button>
          <button
            class="tree-node-action-menu-item is-danger"
            type="button"
            role="menuitem"
            :disabled="longTreeActionsDisabled"
            @click.stop="longTreeItemAction('delete')"
          >
            <AppIcon name="trash" :size="16" />
            <span>{{ t("delete") }}</span>
          </button>
        </template>
        <template v-else-if="nodeMeta.isLongDraftSection">
          <button
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            :disabled="longDraftSectionMoveUpDisabled"
            @click.stop="longDraftSectionAction('move-up')"
          >
            <span>↑</span><span>{{ t("moveUp") }}</span>
          </button>
          <button
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            :disabled="longDraftSectionMoveDownDisabled"
            @click.stop="longDraftSectionAction('move-down')"
          >
            <span>↓</span><span>{{ t("moveDown") }}</span>
          </button>
          <button
            class="tree-node-action-menu-item is-danger"
            type="button"
            role="menuitem"
            @click.stop="longDraftSectionAction('delete')"
          >
            <AppIcon name="trash" :size="16" />
            <span>{{ t("delete") }}</span>
          </button>
        </template>
        <template v-else-if="nodeMeta.isExpertDraftSection">
          <button
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            :disabled="expertSectionMoveUpDisabled"
            @click.stop="expertSectionAction('move-up')"
          >
            <span>↑</span><span>{{ t("moveUp") }}</span>
          </button>
          <button
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            :disabled="expertSectionMoveDownDisabled"
            @click.stop="expertSectionAction('move-down')"
          >
            <span>↓</span><span>{{ t("moveDown") }}</span>
          </button>
          <button
            class="tree-node-action-menu-item is-danger"
            type="button"
            role="menuitem"
            @click.stop="removeExpertSection"
          >
            <AppIcon name="trash" :size="16" />
            <span>{{
              t("deleteMessage", {
                arg0: draftUnitLabel ?? ""
              })
            }}</span>
          </button>
        </template>
        <template v-else-if="nodeMeta.isCharacterItem">
          <button
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            @click.stop="characterItemAction('rename')"
          >
            <AppIcon name="edit" :size="16" /><span>{{ t("rename") }}</span>
          </button>
          <button
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            @click.stop="characterItemAction('move-up')"
          >
            <span>↑</span><span>{{ t("moveUp") }}</span>
          </button>
          <button
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            @click.stop="characterItemAction('move-down')"
          >
            <span>↓</span><span>{{ t("moveDown") }}</span>
          </button>
          <button
            class="tree-node-action-menu-item is-danger"
            type="button"
            role="menuitem"
            @click.stop="characterItemAction('delete')"
          >
            <AppIcon name="trash" :size="16" /><span>{{
              t("deleteCharacterEntry")
            }}</span>
          </button>
        </template>
        <AcademicTreeNodeMenuItems
          v-else-if="nodeMeta.isAcademicMenu"
          :node="node"
          :resource-domain="resourceDomain"
          @close="actionMenuOpen = false"
        />
        <BookActionMenu
          v-else-if="nodeMeta.hasUnifiedBookMenu"
          :directory-enabled="directoryState?.enabled"
          :mapping="mapping"
          @directory="onDirectory"
          :unavailable="node.unavailable || node.missing"
          :pending="
            mysteryBusy ||
            (nodeMeta.hasLongBookAction && longTreeActionsDisabled)
          "
          :pinned="pinned"
          :graphs="
            !!treeGraphs &&
            (node.workspaceType === 'long' ||
              node.workspaceType === 'short' ||
              node.workspaceType === 'script')
          "
          @open-graphs="openGraphs()"
          @action="activateBookAction"
          @toggle-pin="togglePin"
        />
        <MysteryTreeNodeMenuItems
          v-else-if="resourceDomain === 'creation' && node.mysteryItem"
          :node="node"
          @vue:mounted="updateActionMenuPlacement"
          @close="actionMenuOpen = false"
        />
        <template
          v-else-if="
            node.catalogNodeType === 'library' && nodeMeta.libraryDomain
          "
        >
          <button
            v-if="!node.readOnly && !node.unavailable"
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            @click.stop="activateResourceNodeAction('rename-library')"
          >
            <AppIcon name="edit" :size="16" /><span>{{ t("rename") }}</span>
          </button>
          <button
            v-if="!node.unavailable"
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            @click.stop="activateResourceNodeAction('duplicate-library')"
          >
            <AppIcon name="copy" :size="16" />
            <span>{{ t("duplicate") }}</span>
          </button>
          <button
            v-if="!node.unavailable"
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            @click.stop="activateResourceNodeAction('export-library')"
          >
            <AppIcon name="download" :size="16" />
            <span>{{ t("export") }}</span>
          </button>
          <button
            v-if="!node.readOnly && !node.unavailable"
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            @click.stop="activateResourceNodeAction('create-entry')"
          >
            <AppIcon name="plus" :size="16" />
            <span>{{ t("newEntry") }}</span>
          </button>
          <button
            v-if="
              nodeMeta.libraryDomain === 'skill' &&
              !node.readOnly &&
              !node.unavailable
            "
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            @click.stop="activateResourceNodeAction('import-external-skills')"
          >
            <AppIcon name="download" :size="16" />
            <span>{{ t("loadFromOtherSkills") }}</span>
          </button>
          <button
            v-if="
              !node.readOnly &&
              !node.unavailable &&
              libraryEntryClipboardDomain === nodeMeta.libraryDomain
            "
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            @click.stop="activateResourceNodeAction('paste-entry')"
          >
            <AppIcon name="copy" :size="16" />
            <span>{{ t("paste") }}</span>
          </button>
          <div
            v-if="pinnable && !node.readOnly"
            class="tree-node-action-menu-divider"
            role="separator"
          />
          <button
            v-if="!node.readOnly"
            class="tree-node-action-menu-item is-danger"
            type="button"
            role="menuitem"
            @click.stop="activateResourceNodeAction('unregister-library')"
          >
            <AppIcon name="trash" :size="16" />
            <span>{{ t("remove") }}</span>
          </button>
          <button
            v-if="!node.readOnly && !node.unavailable"
            class="tree-node-action-menu-item is-danger"
            type="button"
            role="menuitem"
            @click.stop="activateResourceNodeAction('delete-library')"
          >
            <AppIcon name="trash" :size="16" />
            <span>{{ t("delete") }}</span>
          </button>
        </template>
        <LibraryGroupActionMenu
          v-else-if="node.catalogNodeType === 'group' && nodeMeta.libraryDomain"
          :unavailable="node.unavailable ?? false"
          :read-only="node.readOnly ?? false"
          @action="activateResourceNodeAction"
        />
        <template
          v-else-if="
            node.catalogNodeType === 'document' &&
            node.catalogEntryId &&
            nodeMeta.libraryDomain
          "
        >
          <button
            v-if="!node.readOnly"
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            @click.stop="activateResourceNodeAction('rename-entry')"
          >
            <AppIcon name="edit" :size="16" /><span>{{ t("rename") }}</span>
          </button>
          <LibraryEntryOrganizationMenu
            @open-change="organizationDialogOpen = $event"
            v-if="!node.readOnly && node.libraryId && node.catalogEntryId"
            :domain="nodeMeta.libraryDomain"
            :library-id="node.libraryId"
            :entry-id="node.catalogEntryId"
            @organize="
              emit('resourceNodeAction', {
                domain: nodeMeta.libraryDomain,
                action: 'organize-entries',
                node,
                organizationOperation: $event
              })
            "
          />
          <button
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            @click.stop="activateResourceNodeAction('copy-entry')"
          >
            <AppIcon name="copy" :size="16" />
            <span>{{ t("copy") }}</span>
          </button>
          <button
            v-if="!node.readOnly"
            class="tree-node-action-menu-item is-danger"
            type="button"
            role="menuitem"
            @click.stop="activateResourceNodeAction('remove-entry')"
          >
            <AppIcon name="trash" :size="16" />
            <span>{{ t("deleteEntryFile") }}</span>
          </button>
        </template>
      </div>
    </div>

    <MysteryUnavailableRemoval
      v-if="mysteryRemovalOpen"
      :node="node"
      @close="mysteryRemovalOpen = false"
    />

    <ul v-if="node.children?.length && open" class="tree-children">
      <TreeNodeItem
        v-for="(child, childIndex) in node.children"
        :key="child.id"
        :node="child"
        :depth="depth + 1"
        :selected-id="props.selectedId"
        :resource-domain="resourceDomain"
        :library-entry-clipboard-domain="libraryEntryClipboardDomain"
        :pinnable="isPinnableCatalogNode(child)"
        :pinned="pinnedIds?.includes(child.id) ?? false"
        :pinned-ids="pinnedIds"
        :long-tree-actions-disabled="longTreeActionsDisabled"
        :expert-section-move-up-disabled="
          Boolean(child.expertSectionId) && childIndex === 0
        "
        :expert-section-move-down-disabled="
          Boolean(child.expertSectionId) &&
          childIndex === node.children.length - 1
        "
        :long-draft-section-move-up-disabled="
          child.longWorkspaceSelection?.root === 'draft' &&
          Boolean(child.longWorkspaceSelection?.chapterCardId) &&
          childIndex === 0
        "
        :long-draft-section-move-down-disabled="
          child.longWorkspaceSelection?.root === 'draft' &&
          Boolean(child.longWorkspaceSelection?.chapterCardId) &&
          childIndex === node.children.length - 1
        "
        :long-tree-item-move-up-disabled="
          longTreeItemBoundaries.get(child.id)?.first ?? false
        "
        :long-tree-item-move-down-disabled="
          longTreeItemBoundaries.get(child.id)?.last ?? false
        "
        @select="emit('select', $event)"
        @toggle-pin="emit('togglePin', $event)"
        @book-action="(mode, book) => emit('bookAction', mode, book)"
        @export-book="emit('exportBook', $event)"
        @long-book-action="emit('longBookAction', $event)"
        @resource-node-action="emit('resourceNodeAction', $event)"
        @move-library-entry="emit('moveLibraryEntry', $event)"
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
    </ul>
  </li>
</template>

<style scoped>
.tree-vdir-dot {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: var(--text-tertiary);
}
.tree-vdir-dot[data-tone="success"] {
  background: var(--success);
}
.tree-vdir-dot[data-tone="warning"] {
  background: var(--warning);
}
.tree-vdir-dot[data-tone="danger"] {
  background: var(--danger);
}
.tree-node-action-area.is-menu-open {
  z-index: 30;
}

.tree-node-action-menu.opens-upward {
  top: auto;
  bottom: calc(100% + 3px);
}

.tree-node-action-menu-item:disabled {
  cursor: default;
  opacity: 0.42;
}
</style>
