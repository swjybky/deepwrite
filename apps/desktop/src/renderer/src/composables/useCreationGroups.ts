import { computed, ref, watch } from "vue";
import type {
  CreationBookDragPayload,
  ResourceTreeSection
} from "../types/workspace";
import {
  assignCreationBook,
  groupCreationNodes,
  parseCreationGroups,
  type CreationGroup
} from "../utils/creationGroups";
import { moveCreationResource } from "../utils/creationResourceOrder";
import { uiStorage } from "../utils/uiStorage";

const STORAGE_KEY = "deepwrite:creation-groups";

function loadGroups(): CreationGroup[] {
  try {
    return parseCreationGroups(uiStorage().getItem(STORAGE_KEY));
  } catch {
    return [];
  }
}

export function useCreationGroups(
  section: () => ResourceTreeSection,
  warn: () => void
) {
  const groups = ref(section().id === "creation" ? loadGroups() : []);
  watch(
    groups,
    (value) => {
      try {
        uiStorage().setItem(STORAGE_KEY, JSON.stringify(value));
      } catch {
        warn();
      }
    },
    { deep: true }
  );

  const buckets = computed(() =>
    groupCreationNodes(groups.value, section().nodes)
  );
  const editing = ref<CreationGroup | null | undefined>(undefined);

  function save(name: string): void {
    if (editing.value) editing.value.name = name;
    else
      groups.value.push({
        id: crypto.randomUUID(),
        name,
        collapsed: false,
        bookIds: []
      });
    editing.value = undefined;
  }

  function remove(): void {
    groups.value = groups.value.filter(
      (group) => group.id !== editing.value?.id
    );
    editing.value = undefined;
  }

  function reorder(payload: CreationBookDragPayload): void {
    const byId = new Map(groups.value.map((group) => [group.id, group]));
    groups.value = moveCreationResource([...byId.keys()], payload).map((id) =>
      byId.get(id)!
    );
  }

  function assign(bookId: string, groupId: string | null): void {
    assignCreationBook(groups.value, bookId, groupId);
  }

  return { buckets, editing, save, remove, reorder, assign };
}
