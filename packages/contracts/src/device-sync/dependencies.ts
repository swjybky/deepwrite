import {
  isBuiltinCatalogLibraryId,
  isBuiltinCatalogProjectId
} from "../builtin-catalog";
import { agentSyncDependencies, isAgentSyncItem } from "./agent-items";
import type { SyncItem } from "./schemas";
import { stableSyncJson } from "./value";
import { isRecord } from "@deepwrite/shared";

export function isBuiltinSyncItem(
  item: Pick<SyncItem, "kind" | "id">
): boolean {
  return (
    (item.kind === "material-library" ||
      item.kind === "skill-library" ||
      item.kind === "material-group" ||
      item.kind === "skill-group") &&
    isBuiltinCatalogProjectId(item.id)
  );
}

export function syncDependencies(item: SyncItem): string[] {
  if (isAgentSyncItem(item)) return agentSyncDependencies(item);
  const manifest: unknown = JSON.parse(item.files["deepwrite.json"] ?? "null");
  if (!isRecord(manifest)) return [];
  const result: string[] = [];
  const add = (kind: "skill-library" | "material-library", id: unknown) => {
    if (
      typeof id === "string" &&
      !isBuiltinCatalogLibraryId(
        kind === "skill-library" ? "skill" : "material",
        id
      )
    ) {
      result.push(`${kind}:${id}`);
    }
  };
  for (const [field, kind] of [
    ["linkedMaterialIdsByKind", "material-library"],
    ["linkedSkillIdsByKind", "skill-library"]
  ] as const) {
    const bindings = manifest[field];
    if (isRecord(bindings))
      for (const values of Object.values(bindings))
        if (Array.isArray(values)) for (const id of values) add(kind, id);
  }
  for (const [field, kind] of [
    ["linkedMaterialIds", "material-library"],
    ["linkedSkillIds", "skill-library"]
  ] as const) {
    const ids = manifest[field];
    if (Array.isArray(ids)) for (const id of ids) add(kind, id);
  }
  for (const [field, kind] of [
    ["linkedMaterialEntries", "material-library"],
    ["linkedSkillEntries", "skill-library"]
  ] as const) {
    const entryMap = manifest[field];
    if (isRecord(entryMap)) {
      for (const [libId, entryIds] of Object.entries(entryMap)) {
        if (Array.isArray(entryIds) && entryIds.length > 0) add(kind, libId);
      }
    }
  }
  if (item.kind === "material-group" || item.kind === "skill-group") {
    const kind =
      item.kind === "material-group" ? "material-library" : "skill-library";
    if (Array.isArray(manifest.memberIds)) {
      for (const value of manifest.memberIds) add(kind, value);
    } else if (isRecord(manifest.members)) {
      for (const value of Object.values(manifest.members)) add(kind, value);
    }
  }
  return [...new Set(result)];
}
const REFERENCE_FIELDS = [
  "linkedMaterialIdsByKind",
  "linkedSkillIdsByKind",
  "linkedMaterialIds",
  "linkedSkillIds",
  "memberIds",
  "members",
  "teamIds"
];

/**
 * The item without references to resources that no longer exist anywhere, or null when nothing is left of it.
 * Earlier clients refuse a whole space when one work points to a library the space does not hold.
 */
export function withoutSyncReferences(
  item: SyncItem,
  gone: readonly string[]
): SyncItem | null {
  const manifest: unknown = JSON.parse(item.files["deepwrite.json"] ?? "null");
  if (!gone.length || !isRecord(manifest)) return item;
  const ids = new Set(gone.map((key) => key.slice(key.indexOf(":") + 1)));
  const prune = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.filter((id) => !ids.has(id));
    if (!isRecord(value)) return value;
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => typeof entry !== "string" || !ids.has(entry))
        .map(([key, entry]) => [key, prune(entry)])
    );
  };
  const next = { ...manifest };
  for (const field of REFERENCE_FIELDS)
    if (field in next) next[field] = prune(next[field]);
  for (const field of [
    "linkedMaterialEntries",
    "linkedSkillEntries"
  ] as const) {
    const entryMap = next[field];
    if (!isRecord(entryMap)) continue;
    const pruned = Object.fromEntries(
      Object.entries(entryMap).filter(([libId]) => !ids.has(libId))
    );
    if (Object.keys(pruned).length > 0) next[field] = pruned;
    else delete next[field];
  }
  if (isRecord(next.linkedResourceStageScopes))
    next.linkedResourceStageScopes = Object.fromEntries(
      Object.entries(next.linkedResourceStageScopes).map(([domain, scopes]) => [
        domain,
        isRecord(scopes)
          ? Object.fromEntries(
              Object.entries(scopes).filter(([id]) => !ids.has(id))
            )
          : scopes
      ])
    );
  if (
    item.kind === "team-binding" &&
    Array.isArray(next.teamIds) &&
    !next.teamIds.length
  )
    return null;
  return {
    ...item,
    files: { ...item.files, "deepwrite.json": `${stableSyncJson(next)}\n` }
  };
}

/** A team binding only makes sense with its work, so leaving the work out leaves the binding out too. */
export function isSyncKeyExcluded(
  key: string,
  excludedKeys: readonly string[]
): boolean {
  if (excludedKeys.includes(key)) return true;
  if (!key.startsWith("team-binding:")) return false;
  const id = key.slice("team-binding:".length);
  return (
    excludedKeys.includes(`book:${id}`) ||
    excludedKeys.includes(`long-book:${id}`)
  );
}
export function syncDependencyOrder(key: string): number {
  if (key.startsWith("team-binding:")) return 3;
  return key.startsWith("book:") || key.startsWith("long-book:")
    ? 2
    : key.includes("-group:")
      ? 1
      : 0;
}
