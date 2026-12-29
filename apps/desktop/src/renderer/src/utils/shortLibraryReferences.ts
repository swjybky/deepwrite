import { builtinRefineSkillReferenceOption } from "./composerReferences";
import { withWorkGraphSkills } from "./workGraphBuiltinSkills";
import { locale, createScopedTranslator } from "../i18n";
import {
  ATTACHED_CONTEXT_MAX_ITEMS,
  flattenMaterialIdsByKind,
  flattenSkillIdsByKind,
  resolveResourceBindings,
  type Book,
  type CatalogIndexSnapshot,
  type MaterialKind,
  type SkillKind
} from "@deepwrite/contracts/renderer";
import {
  MATERIAL_KIND_LABELS,
  MATERIAL_STAGE_KINDS,
  SKILL_KIND_LABELS
} from "../data/catalogWorkspace";
import type { ComposerReferenceOption } from "../types/conversation";

const t = createScopedTranslator("workspace.shortLibraryReferences");

function catalogDocumentId(
  domain: "material" | "skill",
  libraryId: string,
  entryId: string
): string {
  return ["catalog", `${domain}-entry`, libraryId, entryId]
    .map((part) => encodeURIComponent(part))
    .join(":");
}

export function creationSkillReferences(
  snapshot: CatalogIndexSnapshot | null,
  book: Book | undefined,
  _allowedKinds?: readonly SkillKind[]
): ComposerReferenceOption[] {
  if (!book) return [];
  const includeManualRevision =
    book.bookType === "short" || book.bookType === "script";
  const combine = (items: ComposerReferenceOption[]) => [
    ...(includeManualRevision
      ? [builtinRefineSkillReferenceOption(locale.value)]
      : []),
    ...withWorkGraphSkills(book.bookType, book.id, items)
  ];
  if (!snapshot) return combine([]);
  const libraries = new Map(
    snapshot.skills.map((library) => [library.id, library])
  );
  const wholeIds =
    book.bookType === "academic"
      ? book.linkedSkillIds
      : flattenSkillIdsByKind(book.linkedSkillIdsByKind);
  const spec = resolveResourceBindings(wholeIds, book.linkedSkillEntries);
  const references: ComposerReferenceOption[] = [];
  const seenEntries = new Set<string>();
  const pushEntry = (
    library: CatalogIndexSnapshot["skills"][number],
    entry: CatalogIndexSnapshot["skills"][number]["entries"][number]
  ): boolean => {
    const key = `${library.id}\u0000${entry.id}`;
    if (entry.contentBytes <= 0 || seenEntries.has(key)) return false;
    seenEntries.add(key);
    references.push({
      id: catalogDocumentId("skill", library.id, entry.id),
      label: `${library.title} · ${entry.title}`,
      detail: t("linkedToThisBook", {
        value: library.customTag ?? SKILL_KIND_LABELS[library.skillKind]
      })
    });
    return references.length >= ATTACHED_CONTEXT_MAX_ITEMS;
  };

  for (const [libraryId, selectedIds] of spec.entryIdsByLibrary.entries()) {
    const library = libraries.get(libraryId);
    if (!library) continue;
    for (const entry of library.entries) {
      if (!selectedIds.has(entry.id)) continue;
      if (pushEntry(library, entry)) return combine(references);
    }
  }
  for (const libraryId of spec.wholeLibraryIds) {
    const library = libraries.get(libraryId);
    if (!library) continue;
    for (const entry of library.entries) {
      if (pushEntry(library, entry)) return combine(references);
    }
  }
  return combine(references);
}

export function creationMaterialReferences(
  snapshot: CatalogIndexSnapshot | null,
  book: Book | undefined,
  _allowedKinds?: readonly MaterialKind[]
): ComposerReferenceOption[] {
  if (!snapshot || !book) return [];
  const libraries = new Map(
    snapshot.materials.map((library) => [library.id, library])
  );
  const wholeIds =
    book.bookType === "academic"
      ? book.linkedMaterialIds
      : flattenMaterialIdsByKind(book.linkedMaterialIdsByKind);
  const spec = resolveResourceBindings(wholeIds, book.linkedMaterialEntries);
  const references: ComposerReferenceOption[] = [];
  const seenEntries = new Set<string>();
  const pushEntry = (
    library: CatalogIndexSnapshot["materials"][number],
    entry: CatalogIndexSnapshot["materials"][number]["entries"][number]
  ) => {
    const entryKind = MATERIAL_STAGE_KINDS[entry.stageId];
    const entryKey = `${library.id}\u0000${entry.id}`;
    if (entry.contentBytes <= 0 || seenEntries.has(entryKey)) return;
    seenEntries.add(entryKey);
    references.push({
      id: catalogDocumentId("material", library.id, entry.id),
      label: `${library.title} · ${entry.title}`,
      detail: t("linkedToThisBook", {
        value: library.customTag ?? MATERIAL_KIND_LABELS[entryKind]
      })
    });
  };

  for (const [libraryId, selectedIds] of spec.entryIdsByLibrary.entries()) {
    const library = libraries.get(libraryId);
    if (!library) continue;
    for (const entry of library.entries) {
      if (!selectedIds.has(entry.id)) continue;
      pushEntry(library, entry);
    }
  }
  for (const libraryId of spec.wholeLibraryIds) {
    const library = libraries.get(libraryId);
    if (!library) continue;
    for (const entry of library.entries) {
      pushEntry(library, entry);
    }
  }
  return references;
}
