import { z } from "zod";
import { CatalogIdSchema, uniqueIds } from "./kinds";

export const MAX_LINKED_RESOURCE_ENTRY_LIBRARIES = 1_000;
export const MAX_LINKED_RESOURCE_ENTRIES_PER_LIBRARY = 4_096;
export const MAX_LINKED_RESOURCE_TOTAL_ENTRIES = 8_192;

export const LinkedLibraryEntryIdsSchema = z
  .array(CatalogIdSchema)
  .min(1)
  .max(MAX_LINKED_RESOURCE_ENTRIES_PER_LIBRARY)
  .refine(uniqueIds, {
    message: "Entry ids within a library must be unique."
  });

export const LinkedResourceEntriesByLibrarySchema = z
  .record(CatalogIdSchema, LinkedLibraryEntryIdsSchema)
  .refine(
    (record) =>
      Object.keys(record).length <= MAX_LINKED_RESOURCE_ENTRY_LIBRARIES,
    { message: "Too many libraries in entry bindings." }
  )
  .refine(
    (record) =>
      Object.values(record).reduce((sum, list) => sum + list.length, 0) <=
      MAX_LINKED_RESOURCE_TOTAL_ENTRIES,
    { message: "Too many total entry bindings." }
  );
export type LinkedResourceEntriesByLibrary = z.infer<
  typeof LinkedResourceEntriesByLibrarySchema
>;

export const LinkedLibraryEntryIdsInputSchema = z
  .array(CatalogIdSchema)
  .max(MAX_LINKED_RESOURCE_ENTRIES_PER_LIBRARY)
  .refine(uniqueIds, {
    message: "Entry ids within a library must be unique."
  });

export const LinkedResourceEntriesByLibraryInputSchema = z
  .record(CatalogIdSchema, LinkedLibraryEntryIdsInputSchema)
  .refine(
    (record) =>
      Object.keys(record).length <= MAX_LINKED_RESOURCE_ENTRY_LIBRARIES,
    { message: "Too many libraries in entry bindings." }
  )
  .refine(
    (record) =>
      Object.values(record).reduce((sum, list) => sum + list.length, 0) <=
      MAX_LINKED_RESOURCE_TOTAL_ENTRIES,
    { message: "Too many total entry bindings." }
  );
export type LinkedResourceEntriesByLibraryInput = z.infer<
  typeof LinkedResourceEntriesByLibraryInputSchema
>;

export type LibraryBindingMode =
  | { readonly mode: "none" }
  | { readonly mode: "all" }
  | { readonly mode: "entries"; readonly entryIds: readonly string[] };

export interface ResolvedResourceBindingSpec {
  readonly wholeLibraryIds: ReadonlySet<string>;
  readonly entryIdsByLibrary: ReadonlyMap<string, ReadonlySet<string>>;
}

export interface ResourceBindingSelectionState {
  readonly wholeLibraryIds: readonly string[];
  readonly entryBindings: LinkedResourceEntriesByLibrary | undefined;
}

export interface MovedResourceEntrySpec {
  readonly sourceLibraryId: string;
  readonly targetLibraryId: string;
  readonly entryId: string;
}

function normalizeIdList(values: Iterable<string>): string[] {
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

/**
 * Normalizes per-library entry bindings for persistence and sync:
 * - Libraries already bound as whole libraries absorb their per-entry bindings.
 * - Duplicate / blank entry ids are removed and sorted deterministically.
 * - Empty libraries are dropped; returns undefined when nothing remains so JSON omits the field.
 */
export function canonicalizeResourceEntryBindings(
  wholeLibraryIds: Iterable<string>,
  rawEntryMap?: Readonly<Record<string, readonly string[]>> | null
): LinkedResourceEntriesByLibrary | undefined {
  if (!rawEntryMap) return undefined;
  const wholeSet = new Set(normalizeIdList(wholeLibraryIds));
  const result: Record<string, string[]> = {};
  const libraryIds = Object.keys(rawEntryMap).sort();
  for (const rawLibId of libraryIds) {
    const libId = rawLibId.trim();
    if (!libId || wholeSet.has(libId)) continue;
    const rawEntries = rawEntryMap[rawLibId];
    if (!Array.isArray(rawEntries)) continue;
    const entries = normalizeIdList(rawEntries).sort();
    if (entries.length > 0) {
      result[libId] = entries;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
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

export function getLibraryBindingMode(
  spec: ResolvedResourceBindingSpec,
  libraryId: string
): LibraryBindingMode {
  if (spec.wholeLibraryIds.has(libraryId)) {
    return { mode: "all" };
  }
  const entries = spec.entryIdsByLibrary.get(libraryId);
  if (entries && entries.size > 0) {
    return { mode: "entries", entryIds: [...entries] };
  }
  return { mode: "none" };
}

export function collectAllBoundLibraryIds(
  wholeLibraryIds: Iterable<string>,
  rawEntryMap?: Readonly<Record<string, readonly string[]>> | null
): string[] {
  const ids = normalizeIdList(wholeLibraryIds);
  const seen = new Set(ids);
  if (rawEntryMap) {
    for (const [rawLibId, rawEntries] of Object.entries(rawEntryMap)) {
      const libId = rawLibId.trim();
      if (
        !libId ||
        seen.has(libId) ||
        !Array.isArray(rawEntries) ||
        rawEntries.length === 0
      ) {
        continue;
      }
      seen.add(libId);
      ids.push(libId);
    }
  }
  return ids;
}

export function toggleWholeLibrarySelection(
  state: ResourceBindingSelectionState,
  libraryId: string
): ResourceBindingSelectionState {
  const targetId = libraryId.trim();
  const whole = normalizeIdList(state.wholeLibraryIds);
  const isWhole = whole.includes(targetId);
  const nextWhole = isWhole
    ? whole.filter((id) => id !== targetId)
    : [...whole, targetId];
  const nextEntriesMap: Record<string, string[]> = {};
  for (const [libId, entries] of Object.entries(state.entryBindings ?? {})) {
    if (libId !== targetId) {
      nextEntriesMap[libId] = [...entries];
    }
  }
  return {
    wholeLibraryIds: nextWhole,
    entryBindings: canonicalizeResourceEntryBindings(nextWhole, nextEntriesMap)
  };
}

export function setLibrariesWholeSelection(
  state: ResourceBindingSelectionState,
  libraryIds: readonly string[],
  selected: boolean
): ResourceBindingSelectionState {
  const targets = normalizeIdList(libraryIds);
  if (targets.length === 0) {
    return {
      wholeLibraryIds: normalizeIdList(state.wholeLibraryIds),
      entryBindings: canonicalizeResourceEntryBindings(
        state.wholeLibraryIds,
        state.entryBindings
      )
    };
  }
  const targetSet = new Set(targets);
  const whole = normalizeIdList(state.wholeLibraryIds);
  const nextWhole = selected
    ? [...whole, ...targets.filter((id) => !whole.includes(id))]
    : whole.filter((id) => !targetSet.has(id));
  const nextEntriesMap: Record<string, string[]> = {};
  for (const [libId, entries] of Object.entries(state.entryBindings ?? {})) {
    if (!targetSet.has(libId)) {
      nextEntriesMap[libId] = [...entries];
    }
  }
  return {
    wholeLibraryIds: nextWhole,
    entryBindings: canonicalizeResourceEntryBindings(nextWhole, nextEntriesMap)
  };
}

export function toggleEntrySelection(
  state: ResourceBindingSelectionState,
  libraryId: string,
  entryId: string,
  currentLibraryEntryIds: readonly string[],
  options?: { allowWholeUpgrade?: boolean }
): ResourceBindingSelectionState {
  const libId = libraryId.trim();
  const targetEntryId = entryId.trim();
  const allowWholeUpgrade = options?.allowWholeUpgrade ?? true;
  const whole = normalizeIdList(state.wholeLibraryIds);
  const libraryEntries = normalizeIdList(currentLibraryEntryIds);
  const isWhole = whole.includes(libId);

  const nextEntriesMap: Record<string, string[]> = {};
  for (const [key, list] of Object.entries(state.entryBindings ?? {})) {
    nextEntriesMap[key] = [...list];
  }

  if (isWhole) {
    const nextWhole = whole.filter((id) => id !== libId);
    const remaining = libraryEntries.filter((id) => id !== targetEntryId);
    if (remaining.length > 0) {
      nextEntriesMap[libId] = remaining;
    } else {
      delete nextEntriesMap[libId];
    }
    return {
      wholeLibraryIds: nextWhole,
      entryBindings: canonicalizeResourceEntryBindings(
        nextWhole,
        nextEntriesMap
      )
    };
  }

  const currentSelected = new Set(nextEntriesMap[libId] ?? []);
  if (currentSelected.has(targetEntryId)) {
    currentSelected.delete(targetEntryId);
  } else {
    currentSelected.add(targetEntryId);
  }

  const allCurrentEntriesSelected =
    allowWholeUpgrade &&
    libraryEntries.length > 0 &&
    libraryEntries.every((id) => currentSelected.has(id));

  if (allCurrentEntriesSelected) {
    const nextWhole = [...whole, libId];
    delete nextEntriesMap[libId];
    return {
      wholeLibraryIds: nextWhole,
      entryBindings: canonicalizeResourceEntryBindings(
        nextWhole,
        nextEntriesMap
      )
    };
  }

  if (currentSelected.size > 0) {
    nextEntriesMap[libId] = [...currentSelected];
  } else {
    delete nextEntriesMap[libId];
  }

  return {
    wholeLibraryIds: whole,
    entryBindings: canonicalizeResourceEntryBindings(whole, nextEntriesMap)
  };
}

export function removeEntrySelection(
  state: ResourceBindingSelectionState,
  libraryId: string,
  entryId: string,
  currentLibraryEntryIds?: readonly string[]
): ResourceBindingSelectionState {
  const libId = libraryId.trim();
  const targetEntryId = entryId.trim();
  const whole = normalizeIdList(state.wholeLibraryIds);
  if (whole.includes(libId)) {
    return toggleEntrySelection(
      state,
      libId,
      targetEntryId,
      currentLibraryEntryIds ?? []
    );
  }
  const nextEntriesMap: Record<string, string[]> = {};
  for (const [key, list] of Object.entries(state.entryBindings ?? {})) {
    if (key !== libId) {
      nextEntriesMap[key] = [...list];
      continue;
    }
    const remaining = list.filter((id) => id !== targetEntryId);
    if (remaining.length > 0) {
      nextEntriesMap[key] = remaining;
    }
  }
  return {
    wholeLibraryIds: whole,
    entryBindings: canonicalizeResourceEntryBindings(whole, nextEntriesMap)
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

export function rewriteMovedEntryBindings(
  wholeLibraryIds: Iterable<string>,
  rawEntryMap: Readonly<Record<string, readonly string[]>> | null | undefined,
  moves: readonly MovedResourceEntrySpec[]
): {
  changed: boolean;
  entryBindings: LinkedResourceEntriesByLibrary | undefined;
} {
  if (!rawEntryMap || moves.length === 0) {
    return {
      changed: false,
      entryBindings: canonicalizeResourceEntryBindings(
        wholeLibraryIds,
        rawEntryMap
      )
    };
  }
  const wholeSet = new Set(normalizeIdList(wholeLibraryIds));
  const next = new Map<string, Set<string>>();
  for (const [libId, entries] of Object.entries(rawEntryMap)) {
    if (!wholeSet.has(libId) && entries.length > 0) {
      next.set(libId, new Set(entries));
    }
  }
  let changed = false;
  for (const move of moves) {
    if (move.sourceLibraryId === move.targetLibraryId) continue;
    const sourceSet = next.get(move.sourceLibraryId);
    if (!sourceSet || !sourceSet.has(move.entryId)) continue;
    sourceSet.delete(move.entryId);
    if (sourceSet.size === 0) {
      next.delete(move.sourceLibraryId);
    }
    if (!wholeSet.has(move.targetLibraryId)) {
      let targetSet = next.get(move.targetLibraryId);
      if (!targetSet) {
        targetSet = new Set<string>();
        next.set(move.targetLibraryId, targetSet);
      }
      targetSet.add(move.entryId);
    }
    changed = true;
  }
  if (!changed) {
    return {
      changed: false,
      entryBindings: canonicalizeResourceEntryBindings(wholeSet, rawEntryMap)
    };
  }
  const record: Record<string, string[]> = {};
  for (const [libId, set] of next.entries()) {
    if (set.size > 0) record[libId] = [...set];
  }
  return {
    changed: true,
    entryBindings: canonicalizeResourceEntryBindings(wholeSet, record)
  };
}
