// Workspace startup reads bindings before any schema validation is needed.
import { MATERIAL_KINDS, SKILL_KINDS } from "../renderer-primitives";
import type {
  LinkedMaterialIdsByKindInput,
  LinkedSkillIdsByKindInput
} from "./kinds";
import type {
  LinkedResourceEntriesByLibrary,
  ResolvedResourceBindingSpec
} from "./resource-bindings";

export function normalizeIdList(values: Iterable<string>): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function flattenMaterialIdsByKind(
  byKind?: LinkedMaterialIdsByKindInput | null
): string[] {
  if (!byKind) return [];
  return normalizeIdList(MATERIAL_KINDS.flatMap((kind) => byKind[kind] ?? []));
}

export function flattenSkillIdsByKind(
  byKind?: LinkedSkillIdsByKindInput | null
): string[] {
  if (!byKind) return [];
  return normalizeIdList(SKILL_KINDS.flatMap((kind) => byKind[kind] ?? []));
}

export function resolveResourceBindings(
  wholeLibraryIds: Iterable<string>,
  rawEntryMap?: Readonly<Record<string, readonly string[]>> | null
): ResolvedResourceBindingSpec {
  const wholeSet = new Set(normalizeIdList(wholeLibraryIds));
  const entryIdsByLibrary = new Map<string, ReadonlySet<string>>();
  if (rawEntryMap) {
    for (const [rawLibId, rawEntries] of Object.entries(rawEntryMap)) {
      const libId = rawLibId.trim();
      if (!libId || wholeSet.has(libId) || !Array.isArray(rawEntries)) continue;
      const entries = normalizeIdList(rawEntries);
      if (entries.length > 0) {
        entryIdsByLibrary.set(libId, new Set(entries));
      }
    }
  }
  return {
    wholeLibraryIds: wholeSet,
    entryIdsByLibrary
  };
}

export function withOptionalResourceEntryBindings(
  linkedMaterialEntries?: LinkedResourceEntriesByLibrary,
  linkedSkillEntries?: LinkedResourceEntriesByLibrary
): {
  linkedMaterialEntries?: LinkedResourceEntriesByLibrary;
  linkedSkillEntries?: LinkedResourceEntriesByLibrary;
} {
  return {
    ...(linkedMaterialEntries ? { linkedMaterialEntries } : {}),
    ...(linkedSkillEntries ? { linkedSkillEntries } : {})
  };
}
