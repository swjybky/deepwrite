import type { ResourceTreeNode } from "../types/workspace";

export interface CreationGroup {
  id: string;
  name: string;
  collapsed: boolean;
  bookIds: string[];
}

export function parseCreationGroups(raw: string | null): CreationGroup[] {
  if (!raw) return [];
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(stored)) return [];
  const groups: CreationGroup[] = [];
  const ids = new Set<string>();
  const claimed = new Set<string>();
  for (const item of stored) {
    if (
      typeof item?.id !== "string" ||
      !item.id.trim() ||
      ids.has(item.id) ||
      typeof item.name !== "string" ||
      !item.name.trim() ||
      !Array.isArray(item.bookIds)
    )
      continue;
    ids.add(item.id);
    const bookIds: string[] = [];
    for (const id of item.bookIds) {
      if (typeof id !== "string" || !id.trim() || claimed.has(id)) continue;
      claimed.add(id);
      bookIds.push(id);
    }
    groups.push({
      id: item.id,
      name: item.name.trim(),
      collapsed: item.collapsed === true,
      bookIds
    });
  }
  return groups;
}

export function assignCreationBook(
  groups: CreationGroup[],
  bookId: string,
  groupId: string | null
): void {
  const target = groups.find((group) => group.id === groupId);
  if (groupId !== null && !target) return;
  const previous = groups.find((group) => group.bookIds.includes(bookId));
  if (previous === target) return;
  if (previous) previous.bookIds.splice(previous.bookIds.indexOf(bookId), 1);
  target?.bookIds.push(bookId);
}

interface CreationBucket {
  group: CreationGroup | null;
  nodes: ResourceTreeNode[];
}

// Only project visible books. Pinned and still-loading books keep their membership.
export function groupCreationNodes(
  groups: CreationGroup[],
  nodes: ResourceTreeNode[]
): CreationBucket[] {
  if (!groups.length) return [{ group: null, nodes }];
  const byBook = new Map<string, CreationBucket>();
  const buckets: CreationBucket[] = groups.map((group) => {
    const bucket: CreationBucket = { group, nodes: [] };
    for (const id of group.bookIds) byBook.set(id, bucket);
    return bucket;
  });
  const remaining: CreationBucket = { group: null, nodes: [] };
  for (const node of nodes) (byBook.get(node.id) ?? remaining).nodes.push(node);
  return [...buckets, remaining];
}
