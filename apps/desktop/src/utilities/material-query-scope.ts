import {
  MATERIAL_KINDS,
  materialPreview,
  MATERIAL_STAGE_KINDS,
  resolveResourceBindings,
  type CatalogIndexSnapshot,
  type LongBookSummary,
  type MaterialReadScope,
  type MaterialKind,
  type MysteryBookSummary
} from "@deepwrite/contracts";

export interface MaterialCandidate {
  id: string;
  libraryId: string;
  entryId: string;
  title: string;
  entryTitle: string;
  libraryTitle: string;
  overview?: boolean;
  pinned?: boolean;
  kind: MaterialKind;
  stamp: string;
}

/** Entries Main places in a run's context catalog before the agent pages. */
export const MATERIAL_CATALOG_FIRST_PAGE = 64;

/**
 * Lets every linked library show its leading entries (its index) on the first
 * page: each library contributes up to K entries first, then the rest follow
 * in their original order. Nothing moves when everything fits on one page.
 */
export function orderByLibraryQuota<T extends { libraryId: string }>(
  candidates: readonly T[],
  page = MATERIAL_CATALOG_FIRST_PAGE
): T[] {
  const libraries = new Set(candidates.map(({ libraryId }) => libraryId));
  if (libraries.size < 2 || candidates.length <= page) return [...candidates];
  const quota = Math.max(4, Math.floor(page / libraries.size));
  const taken = new Map<string, number>();
  const head: T[] = [];
  const tail: T[] = [];
  for (const candidate of candidates) {
    const count = taken.get(candidate.libraryId) ?? 0;
    if (count < quota) {
      head.push(candidate);
      taken.set(candidate.libraryId, count + 1);
    } else tail.push(candidate);
  }
  return [...head, ...tail];
}

/** Re-evaluated against persisted bindings for every query, including reads. */
export function scopedMaterialCandidates(
  index: CatalogIndexSnapshot,
  scope: MaterialReadScope,
  longBook?: LongBookSummary,
  notices: string[] = [],
  mysteryBook?: MysteryBookSummary
): MaterialCandidate[] {
  const book =
    scope.bookType === "mystery"
      ? mysteryBook
      : scope.bookType === "long"
        ? longBook
        : index.books.find(
            (item) =>
              item.id === scope.bookId && item.bookType === scope.bookType
          );
  if (!book || book.id !== scope.bookId) {
    throw new Error(
      scope.bookType === "mystery"
        ? "关联素材所属剧本杀作品不存在或已不可读。"
        : "关联素材所属书籍不存在或已不可读。"
    );
  }
  const wholeLibraryIds =
    "linkedMaterialIds" in book
      ? book.linkedMaterialIds
      : MATERIAL_KINDS.flatMap((kind) => book.linkedMaterialIdsByKind[kind]);
  const spec = resolveResourceBindings(
    wholeLibraryIds,
    book.linkedMaterialEntries
  );

  const librariesById = new Map(
    index.materials.map((library) => [library.id, library])
  );
  const used = new Set<string>();
  const pushEntry = (
    target: MaterialCandidate[],
    library: CatalogIndexSnapshot["materials"][number],
    entry: CatalogIndexSnapshot["materials"][number]["entries"][number],
    pinned: boolean
  ) => {
    if (entry.contentBytes === 0) return;
    const entryKind: MaterialKind =
      MATERIAL_STAGE_KINDS[entry.stageId] ??
      (library.materialKind === "mixed" ? "other" : library.materialKind);
    if (!scope.kinds.includes(entryKind)) return;
    const base = `material:${library.id}:${entry.id}`;
    let id = base;
    for (let suffix = 2; used.has(id); suffix++) id = `${base}:${suffix}`;
    used.add(id);
    const combined = `${library.title} · ${entry.title}`;
    const suffix = ` · ${entry.id.slice(-12)}`;
    target.push({
      id,
      libraryId: library.id,
      entryId: entry.id,
      title:
        combined.length <= 240
          ? combined
          : `${combined.slice(0, 240 - suffix.length)}${suffix}`,
      entryTitle: entry.title,
      libraryTitle: library.title,
      ...(pinned ? { pinned: true } : {}),
      kind: entryKind,
      stamp: entry.contentStamp
    });
  };

  // Single-entry selections are prioritized ahead of whole-library bulk entries
  // so hand-picked entries stay visible inside the 64-entry first-page budget.
  const pinnedCandidates: MaterialCandidate[] = [];
  for (const [libraryId, selectedIds] of spec.entryIdsByLibrary.entries()) {
    const library = librariesById.get(libraryId);
    if (!library) {
      if (notices.length < 20)
        notices.push(
          `关联素材库「${materialPreview(libraryId, 240)}」不存在或分类已变化，请检查关联。`
        );
      continue;
    }
    const entriesById = new Map(
      library.entries.map((entry) => [entry.id, entry])
    );
    for (const entryId of selectedIds) {
      const entry = entriesById.get(entryId);
      if (!entry) {
        if (notices.length < 20)
          notices.push(
            `关联素材条目「${materialPreview(library.title, 120)} / ${materialPreview(entryId, 120)}」不存在（entry-not-found），已跳过。`
          );
        continue;
      }
      pushEntry(pinnedCandidates, library, entry, true);
    }
  }

  const wholeCandidates: MaterialCandidate[] = [];
  for (const libraryId of spec.wholeLibraryIds) {
    const library = librariesById.get(libraryId);
    if (!library) {
      if (notices.length < 20)
        notices.push(
          `关联素材库「${materialPreview(libraryId, 240)}」不存在或分类已变化，请检查关联。`
        );
      continue;
    }
    for (const entry of library.entries) {
      pushEntry(wholeCandidates, library, entry, false);
    }
  }

  const remainingPage = Math.max(
    1,
    MATERIAL_CATALOG_FIRST_PAGE - pinnedCandidates.length
  );
  return [
    ...pinnedCandidates,
    ...orderByLibraryQuota(wholeCandidates, remainingPage)
  ];
}
