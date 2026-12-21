import { computed, ref, watch, type Ref } from "vue";
import type { ResourceTreeNode } from "../types/workspace";
import {
  isResourceDescendantOf,
  isWorkspaceBookNode,
  resourceTreeContainsResource
} from "../utils/resourceTreeLookup";
import type {
  SidebarTreeDisclosureContext,
  SidebarTreeSelectionContext
} from "./sidebarSelectionContext";

export function useTreeNodeDisclosure(
  node: () => ResourceTreeNode,
  selectedId: () => string,
  options: {
    initialOpen?: boolean;
    selectionActive?: Readonly<Ref<boolean>>;
    treeSelection?: SidebarTreeSelectionContext | undefined;
    disclosure?: SidebarTreeDisclosureContext | undefined;
  } = {}
) {
  const disclosed = ref(
    options.disclosure?.get(node().id) ?? options.initialOpen ?? false
  );
  let openedBySelection = false;
  const open = computed({
    get: () => disclosed.value,
    set(value: boolean) {
      openedBySelection = false;
      disclosed.value = value;
      options.disclosure?.set(node().id, value);
    }
  });
  const hasChildren = computed(() => Boolean(node().children?.length));
  const containsSelection = computed(() => {
    if (!hasChildren.value) return false;
    const current = node();
    const selection = selectedId();
    if (!selection) return false;
    if (current.selectableBranch && current.id === selection) return true;
    if (options.treeSelection) {
      return options.treeSelection.selectedAncestorIds.value.has(current.id);
    }
    return resourceTreeContainsResource(current.children ?? [], selection);
  });
  let selectionWasContained = false;

  watch(
    [
      () => (hasChildren.value ? selectedId() : ""),
      containsSelection,
      () =>
        hasChildren.value ? (options.selectionActive?.value ?? true) : false
    ],
    ([selection, contains, active], [previousSelection, , wasActive]) => {
      if (!hasChildren.value) return;
      const current = node();
      const persisted = options.disclosure?.get(current.id);
      if (
        !contains &&
        selection !== previousSelection &&
        openedBySelection &&
        persisted === undefined &&
        isWorkspaceBookNode(current)
      ) {
        disclosed.value = false;
        openedBySelection = false;
      }
      const hasDescendant = (candidateId: string): boolean => {
        if (options.treeSelection) {
          return isResourceDescendantOf(
            options.treeSelection.parentIdByResourceId.value,
            current.id,
            candidateId
          );
        }
        return resourceTreeContainsResource(
          current.children ?? [],
          candidateId
        );
      };
      const replacingRemovedSelection = Boolean(
        wasActive &&
        selectionWasContained &&
        previousSelection &&
        selection !== previousSelection &&
        previousSelection !== current.id &&
        !hasDescendant(previousSelection)
      );
      const collapsingSelectedBranch = Boolean(
        wasActive &&
        !open.value &&
        current.selectableBranch &&
        selection === current.id &&
        previousSelection &&
        hasDescendant(previousSelection)
      );
      // The refreshed tree can publish before its fallback selection. Remember
      // membership until the selection changes so a manual collapse survives.
      selectionWasContained =
        selection !== previousSelection
          ? contains
          : selectionWasContained || contains;
      if (
        !contains ||
        !active ||
        persisted === false ||
        replacingRemovedSelection ||
        collapsingSelectedBranch
      )
        return;
      if (!disclosed.value) {
        openedBySelection = true;
        disclosed.value = true;
      }
    },
    { immediate: true }
  );

  return { open };
}
