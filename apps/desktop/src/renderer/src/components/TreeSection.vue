<script setup lang="ts">
import { isPinnableCatalogNode } from "../utils/pinnedResources";
import { createScopedTranslator } from "../i18n";
import { computed, inject, onBeforeUnmount, onMounted, ref } from "vue";
import type {
  BookResourceDialogMode,
  CatalogResourceNodeActionPayload,
  CatalogLibraryEntryDragPayload,
  CreationBookDragPayload,
  IconName,
  LongBookResourceNodeActionPayload,
  LongTreeItemAction,
  ResourceSectionAction,
  ResourceSectionActionPayload,
  ResourceTreeNode,
  ResourceTreeSection
} from "../types/workspace";
import CreationGroupBranch from "./CreationGroupBranch.vue";
import CreationGroupDialog from "./CreationGroupDialog.vue";
import { useCreationGroups } from "../composables/useCreationGroups";
import { uiMessage } from "../ui-feedback";
import AppIcon from "./AppIcon.vue";
import TreeNodeItem from "./TreeNodeItem.vue";
import { useCreationBookDrag } from "../composables/useCreationBookDrag";
import { useTreeNodeDisclosure } from "../composables/useTreeNodeDisclosure";
import {
  SIDEBAR_SELECTION_ACTIVE,
  SIDEBAR_TREE_DISCLOSURE,
  SIDEBAR_TREE_SELECTION
} from "../composables/sidebarSelectionContext";

const t = createScopedTranslator("components.treeSection");

const props = defineProps<{
  section: ResourceTreeSection;
  selectedId?: string | undefined;
  pinnedIds?: string[];
  libraryEntryClipboardDomain?: "skill" | "material" | undefined;
  longTreeActionsDisabled?: boolean;
}>();

const emit = defineEmits<{
  select: [node: ResourceTreeNode];
  togglePin: [node: ResourceTreeNode];
  bookAction: [mode: BookResourceDialogMode, node: ResourceTreeNode];
  exportBook: [node: ResourceTreeNode];
  longBookAction: [payload: LongBookResourceNodeActionPayload];
  resourceAction: [payload: ResourceSectionActionPayload];
  resourceNodeAction: [payload: CatalogResourceNodeActionPayload];
  moveLibraryEntry: [payload: CatalogLibraryEntryDragPayload];
  reorderCreationBook: [payload: CreationBookDragPayload];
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

const injectedSelection = inject(SIDEBAR_TREE_SELECTION, undefined);
const injectedDisclosure = inject(SIDEBAR_TREE_DISCLOSURE, undefined);
const { open } = useTreeNodeDisclosure(
  () => ({
    id: props.section.id,
    label: props.section.label,
    children: props.section.nodes
  }),
  () => props.selectedId ?? injectedSelection?.selectedId.value ?? "",
  {
    initialOpen: true,
    selectionActive: inject(SIDEBAR_SELECTION_ACTIVE, ref(true)),
    treeSelection:
      props.selectedId === undefined ? injectedSelection : undefined,
    disclosure: injectedDisclosure
  }
);
const collapsed = computed({
  get: () => !open.value,
  set: (value: boolean) => {
    open.value = !value;
  }
});
const actionMenuOpen = ref(false);
const actionArea = ref<HTMLElement | null>(null);
const groups = useCreationGroups(
  () => props.section,
  () => uiMessage.warning(t("groupSaveFailed"))
);
const { buckets, editing } = groups;
const drag = useCreationBookDrag(
  () => props.section.id,
  (payload) => emit("reorderCreationBook", payload),
  groups
);

const actionItems = computed<
  Array<{
    id: ResourceSectionAction;
    label: string;
    icon: IconName;
  }>
>(() => {
  const resourceName =
    props.section.id === "creation"
      ? t("book")
      : props.section.id === "skill"
        ? t("skillLibrary")
        : t("materialLibrary");
  return [
    ...(props.section.id === "creation"
      ? []
      : [
          {
            id: "create-entry" as const,
            label: t("newEntry"),
            icon: "plus" as const
          }
        ]),
    {
      id: "create",
      label:
        props.section.id === "creation"
          ? t("newWork")
          : t("newValue", { arg0: resourceName }),
      icon: "plus"
    },
    ...(props.section.id === "creation"
      ? ([
          {
            id: "create-from-template",
            label: t("createFromTemplate"),
            icon: "plus"
          }
        ] as const)
      : []),
    { id: "create-group", label: t("newGroup"), icon: "folder" },
    {
      id: props.section.id === "creation" ? "choose-open-book" : "import",
      label:
        props.section.id === "creation"
          ? t("openExistingWork")
          : t("openExistingValue", {
              arg0: resourceName
            }),
      icon: "folder"
    },
    ...(props.section.id === "creation"
      ? ([
          {
            id: "choose-import-book",
            label: t("importExistingWork"),
            icon: "archive"
          },
          {
            id: "refresh-long-books",
            label: t("refreshNovels"),
            icon: "history"
          }
        ] as const)
      : []),
    ...(props.section.id === "creation"
      ? []
      : ([
          {
            id: "import-library-package",
            label:
              props.section.id === "skill"
                ? t("importSkillPackage")
                : t("importMaterialPackage"),
            icon: "archive"
          },
          {
            id: "import-external-library",
            label: t("importValueFromFilesOrFolders", {
              arg0: props.section.id === "skill" ? t("skill") : t("material")
            }),
            icon: "download"
          }
        ] as const))
  ];
});

function activateResourceAction(action: ResourceSectionAction): void {
  actionMenuOpen.value = false;
  if (props.section.id === "creation" && action === "create-group") {
    editing.value = null;
    return;
  }
  emit("resourceAction", { domain: props.section.id, action });
}

function handleDocumentPointerDown(event: PointerEvent): void {
  if (actionArea.value?.contains(event.target as Node)) {
    return;
  }
  actionMenuOpen.value = false;
}

function handleDocumentKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    actionMenuOpen.value = false;
  }
}

onMounted(() => {
  document.addEventListener("pointerdown", handleDocumentPointerDown);
  document.addEventListener("keydown", handleDocumentKeydown);
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", handleDocumentPointerDown);
  document.removeEventListener("keydown", handleDocumentKeydown);
});
</script>

<template>
  <section class="resource-section" :class="{ 'is-collapsed': collapsed }">
    <div
      class="resource-section-heading"
      :class="drag.dropClass(null)"
      @dragover="drag.overGroup($event, null)"
      @dragleave="drag.leave($event, null)"
      @drop="drag.dropGroup($event, null)"
    >
      <button
        class="section-toggle"
        type="button"
        :aria-expanded="!collapsed"
        :aria-label="
          collapsed
            ? t('expandValue', { arg0: section.label })
            : t('collapseValue', { arg0: section.label })
        "
        @click="collapsed = !collapsed"
      >
        <AppIcon :name="section.icon" :size="15" />
        <span>{{ section.label }}</span>
        <AppIcon class="section-toggle-chevron" name="chevron" :size="13" />
      </button>
      <div ref="actionArea" class="section-action-area">
        <button
          class="section-action"
          :class="{ 'is-active': actionMenuOpen }"
          type="button"
          :aria-label="
            t('createOrImportValue', {
              arg0: section.label
            })
          "
          :aria-expanded="actionMenuOpen"
          aria-haspopup="menu"
          @click="actionMenuOpen = !actionMenuOpen"
        >
          <AppIcon name="plus" :size="14" />
        </button>

        <div v-if="actionMenuOpen" class="section-action-menu" role="menu">
          <button
            v-for="item in actionItems"
            :key="item.id"
            class="section-action-menu-item"
            type="button"
            role="menuitem"
            :data-resource-action="`${section.id}-${item.id}`"
            @click="activateResourceAction(item.id)"
          >
            <AppIcon :name="item.icon" :size="17" />
            <span>{{ item.label }}</span>
          </button>
        </div>
      </div>
    </div>

    <ul
      v-if="!collapsed"
      class="resource-tree"
      :aria-label="t('contentUnderValue', { arg0: section.label })"
    >
      <CreationGroupBranch
        v-for="({ group, nodes }, index) in buckets"
        :key="group?.id ?? 'ungrouped'"
        :group="group"
        :count="nodes.length"
        :index="index"
        :drag="drag"
        @toggle="$event.collapsed = !$event.collapsed"
        @edit="editing = $event"
      >
        <TreeNodeItem
          v-for="node in nodes"
          :key="node.id"
          :node="node"
          :depth="group ? 1 : 0"
          :selected-id="props.selectedId"
          :pinnable="isPinnableCatalogNode(node)"
          :pinned="pinnedIds?.includes(node.id) ?? false"
          :pinned-ids="pinnedIds"
          :resource-domain="section.id"
          :library-entry-clipboard-domain="libraryEntryClipboardDomain"
          :long-tree-actions-disabled="longTreeActionsDisabled"
          :creation-book-draggable="drag.canDrag(node)"
          :class="drag.dropClass(node.id)"
          @dragstart="drag.start($event, node, group?.id ?? null)"
          @dragover="drag.over($event, node)"
          @dragleave="drag.leave($event, node.id)"
          @drop="drag.drop($event, node, group?.id ?? null)"
          @dragend="drag.end"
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
      </CreationGroupBranch>
    </ul>
    <CreationGroupDialog
      v-if="editing !== undefined"
      :group="editing"
      @close="editing = undefined"
      @save="
        groups.save($event);
        collapsed = false;
      "
      @remove="groups.remove"
    />
  </section>
</template>
