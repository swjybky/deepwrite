import { computed, ref } from "vue";
import type {
  CreationBookDragPayload,
  ResourceDomain,
  ResourceTreeNode
} from "../types/workspace";
import { isWorkspaceBookNode } from "../utils/resourceTreeLookup";

export function canDragCreationBook(
  domain: ResourceDomain,
  node: ResourceTreeNode
): boolean {
  return (
    domain === "creation" &&
    isWorkspaceBookNode(node) &&
    !node.unavailable &&
    !node.missing
  );
}

export function creationBookDropPosition(
  clientY: number,
  bounds: Pick<DOMRect, "top" | "height">
): CreationBookDragPayload["position"] {
  return clientY < bounds.top + bounds.height / 2 ? "before" : "after";
}

function eventRow(
  event: DragEvent,
  node: ResourceTreeNode
): HTMLElement | undefined {
  if (!(event.target instanceof Element)) return undefined;
  const row = event.target.closest<HTMLElement>(".tree-row");
  return row?.dataset.resourceId === node.id ? row : undefined;
}

interface GroupActions {
  assign(bookId: string, groupId: string | null): void;
  reorder(payload: CreationBookDragPayload): void;
}

type DragSource =
  | { kind: "book"; id: string; groupId: string | null }
  | { kind: "group"; id: string; index: number };

export function useCreationBookDrag(
  domain: () => ResourceDomain,
  emitMove: (payload: CreationBookDragPayload) => void,
  groups: GroupActions
) {
  const source = ref<DragSource | null>(null);
  const dropTarget = ref<{
    id: string | null;
    position: "before" | "after" | "inside";
  } | null>(null);
  const draggingMember = computed(
    () => source.value?.kind === "book" && !!source.value.groupId
  );

  function canDrag(node: ResourceTreeNode): boolean {
    return canDragCreationBook(domain(), node);
  }

  function begin(event: DragEvent, item: DragSource): void {
    source.value = item;
    event.dataTransfer?.setData(
      `application/x-deepwrite-creation-${item.kind}`,
      item.id
    );
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
  }

  function start(
    event: DragEvent,
    node: ResourceTreeNode,
    groupId: string | null
  ): void {
    if (canDrag(node) && eventRow(event, node)) {
      begin(event, { kind: "book", id: node.id, groupId });
    }
  }

  function startGroup(event: DragEvent, id: string, index: number): void {
    begin(event, { kind: "group", id, index });
  }

  function mark(
    event: DragEvent,
    id: string | null,
    position: "before" | "after" | "inside"
  ): void {
    event.preventDefault();
    dropTarget.value = { id, position };
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  }

  function over(event: DragEvent, node: ResourceTreeNode): void {
    if (source.value?.kind !== "book" || source.value.id === node.id) return;
    const row = eventRow(event, node);
    if (row)
      mark(
        event,
        node.id,
        creationBookDropPosition(event.clientY, row.getBoundingClientRect())
      );
  }

  function overGroup(
    event: DragEvent,
    id: string | null,
    index?: number
  ): void {
    const item = source.value;
    if (item?.kind === "book" && item.groupId !== id) mark(event, id, "inside");
    if (item?.kind === "group" && id && item.id !== id && index !== undefined) {
      // Move to the target slot even when released at the center of an adjacent group.
      mark(event, id, item.index < index ? "after" : "before");
    }
  }

  function leave(event: DragEvent, id: string | null): void {
    if (dropTarget.value?.id !== id) return;
    if (
      event.currentTarget instanceof HTMLElement &&
      event.relatedTarget instanceof Node &&
      event.currentTarget.contains(event.relatedTarget)
    )
      return;
    dropTarget.value = null;
  }

  function drop(
    event: DragEvent,
    node: ResourceTreeNode,
    groupId: string | null
  ): void {
    const item = source.value;
    if (item?.kind !== "book" || item.id === node.id) return;
    const row = eventRow(event, node);
    if (!row) return;
    event.preventDefault();
    const position = creationBookDropPosition(
      event.clientY,
      row.getBoundingClientRect()
    );
    end();
    groups.assign(item.id, groupId);
    emitMove({ sourceId: item.id, targetId: node.id, position });
  }

  function dropGroup(event: DragEvent, id: string | null): void {
    const item = source.value;
    const target = dropTarget.value;
    if (!item || target?.id !== id) return;
    event.preventDefault();
    end();
    if (item.kind === "book") groups.assign(item.id, id);
    else if (id && target.position !== "inside") {
      groups.reorder({
        sourceId: item.id,
        targetId: id,
        position: target.position
      });
    }
  }

  function end(): void {
    source.value = null;
    dropTarget.value = null;
  }

  function dropClass(id: string | null): Record<string, boolean> {
    const position =
      dropTarget.value?.id === id ? dropTarget.value.position : undefined;
    return {
      "is-creation-book-drop-before": position === "before",
      "is-creation-book-drop-after": position === "after",
      "is-creation-group-target": position === "inside"
    };
  }

  return {
    canDrag,
    draggingMember,
    dropClass,
    start,
    startGroup,
    over,
    overGroup,
    leave,
    drop,
    dropGroup,
    end
  };
}
