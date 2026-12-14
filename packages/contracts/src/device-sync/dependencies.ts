import {
  isBuiltinCatalogLibraryId,
  isBuiltinCatalogProjectId
} from "../builtin-catalog";
import { agentSyncDependencies, isAgentSyncItem } from "./agent-items";
import type { SyncItem } from "./schemas";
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
export function syncDependencyOrder(key: string): number {
  if (key.startsWith("team-binding:")) return 3;
  if (key.startsWith("team-default:")) return 1;
  return key.startsWith("book:") || key.startsWith("long-book:")
    ? 2
    : key.includes("-group:")
      ? 1
      : 0;
}
