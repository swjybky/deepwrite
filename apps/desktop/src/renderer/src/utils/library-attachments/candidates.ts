import { createScopedTranslator } from "../../i18n";
import {
  MATERIAL_KINDS,
  SKILL_KINDS,
  resolveMaterialMetadata,
  resolveResourceBindings,
  isOnDemandMaterial,
  type CatalogSnapshot,
  type MaterialKind,
  type SkillKind
} from "@deepwrite/contracts/renderer";
import { MATERIAL_STAGE_KINDS } from "../../data/catalogWorkspace";
import {
  attachmentTitle,
  uniqueAttachmentId,
  type AttachmentCandidate,
  type LibraryAttachmentBindingTarget,
  type LibraryAttachmentDiagnostic
} from "./shared";

const t = createScopedTranslator("workspace.candidates");

export function collectMaterialCandidates(
  snapshot: CatalogSnapshot,
  book: LibraryAttachmentBindingTarget,
  diagnostics: LibraryAttachmentDiagnostic[]
): AttachmentCandidate<MaterialKind>[] {
  const libraries = new Map(
    snapshot.materials.map((library) => [library.id, library])
  );
  const candidates: AttachmentCandidate<MaterialKind>[] = [];
  const usedAttachmentIds = new Set<string>();

  const expectedKindByLib = new Map<string, MaterialKind>();
  const wholeLibraryIds =
    book.bookType === "academic"
      ? [...book.linkedMaterialIds]
      : MATERIAL_KINDS.flatMap((selectedKind) =>
          book.linkedMaterialIdsByKind[selectedKind].map((libraryId) => {
            if (!expectedKindByLib.has(libraryId)) {
              expectedKindByLib.set(libraryId, selectedKind);
            }
            return libraryId;
          })
        );

  const spec = resolveResourceBindings(
    wholeLibraryIds,
    book.linkedMaterialEntries
  );

  const pushEntry = (
    library: CatalogSnapshot["materials"][number],
    entry: CatalogSnapshot["materials"][number]["entries"][number],
    pinned: boolean
  ) => {
    if (!entry.body.trim() || (!pinned && isOnDemandMaterial(entry.body))) {
      return;
    }
    const entryKind = MATERIAL_STAGE_KINDS[entry.stageId];
    const baseId = `material:${library.id}:${entry.id}`;
    candidates.push({
      domain: "material",
      libraryId: library.id,
      entryId: entry.id,
      attachmentId: uniqueAttachmentId(baseId, usedAttachmentIds),
      title: attachmentTitle(library.title, entry.title, entry.id),
      content: entry.body,
      metadata: resolveMaterialMetadata({
        id: entry.id,
        title: entry.title,
        content: entry.body
      }),
      kind: entryKind
    });
  };

  // Prioritize hand-picked single entries ahead of whole-library entries within the 64-item budget.
  for (const [libraryId, selectedIds] of spec.entryIdsByLibrary.entries()) {
    const library = libraries.get(libraryId);
    if (!library) {
      diagnostics.push({
        code: "library-not-found",
        domain: "material",
        message: t("linkedMaterialLibraryDoesNotExist", { libraryId }),
        bookId: book.id,
        libraryId
      });
      continue;
    }
    const entriesById = new Map(
      library.entries.map((entry) => [entry.id, entry])
    );
    for (const entryId of selectedIds) {
      const entry = entriesById.get(entryId);
      if (!entry) {
        diagnostics.push({
          code: "entry-not-found",
          domain: "material",
          message: t("linkedMaterialEntryDoesNotExist", {
            libraryTitle: library.title,
            entryId
          }),
          bookId: book.id,
          libraryId,
          entryId
        });
        continue;
      }
      pushEntry(library, entry, true);
    }
  }

  for (const libraryId of spec.wholeLibraryIds) {
    const expectedKind = expectedKindByLib.get(libraryId);
    const library = libraries.get(libraryId);
    if (!library) {
      diagnostics.push({
        code: "library-not-found",
        domain: "material",
        message: t("linkedMaterialLibraryDoesNotExist", { libraryId }),
        bookId: book.id,
        libraryId,
        ...(expectedKind ? { expectedKind } : {})
      });
      continue;
    }
    for (const entry of library.entries) {
      pushEntry(library, entry, false);
    }
  }
  return candidates;
}

export function collectSkillCandidates(
  snapshot: CatalogSnapshot,
  book: LibraryAttachmentBindingTarget,
  diagnostics: LibraryAttachmentDiagnostic[]
): AttachmentCandidate<SkillKind>[] {
  const libraries = new Map(
    snapshot.skills.map((library) => [library.id, library])
  );
  const candidates: AttachmentCandidate<SkillKind>[] = [];
  const usedAttachmentIds = new Set<string>();

  const expectedKindByLib = new Map<string, SkillKind>();
  const wholeLibraryIds =
    book.bookType === "academic"
      ? [...book.linkedSkillIds]
      : SKILL_KINDS.flatMap((selectedKind) =>
          book.linkedSkillIdsByKind[selectedKind].map((libraryId) => {
            if (!expectedKindByLib.has(libraryId)) {
              expectedKindByLib.set(libraryId, selectedKind);
            }
            return libraryId;
          })
        );

  const spec = resolveResourceBindings(
    wholeLibraryIds,
    book.linkedSkillEntries
  );

  const pushEntry = (
    library: CatalogSnapshot["skills"][number],
    entry: CatalogSnapshot["skills"][number]["entries"][number]
  ) => {
    if (!entry.body.trim()) return;
    const baseId = `skill:${library.id}:${entry.id}`;
    candidates.push({
      domain: "skill",
      libraryId: library.id,
      entryId: entry.id,
      attachmentId: uniqueAttachmentId(baseId, usedAttachmentIds),
      title: attachmentTitle(library.title, entry.title, entry.id),
      content: entry.body,
      kind: library.skillKind
    });
  };

  // Prioritize hand-picked single entries ahead of whole-library entries within the 64-item budget.
  for (const [libraryId, selectedIds] of spec.entryIdsByLibrary.entries()) {
    const library = libraries.get(libraryId);
    if (!library) {
      diagnostics.push({
        code: "library-not-found",
        domain: "skill",
        message: t("linkedSkillLibraryDoesNotExist", { libraryId }),
        bookId: book.id,
        libraryId
      });
      continue;
    }
    const entriesById = new Map(
      library.entries.map((entry) => [entry.id, entry])
    );
    for (const entryId of selectedIds) {
      const entry = entriesById.get(entryId);
      if (!entry) {
        diagnostics.push({
          code: "entry-not-found",
          domain: "skill",
          message: t("linkedSkillEntryDoesNotExist", {
            libraryTitle: library.title,
            entryId
          }),
          bookId: book.id,
          libraryId,
          entryId
        });
        continue;
      }
      pushEntry(library, entry);
    }
  }

  for (const libraryId of spec.wholeLibraryIds) {
    const expectedKind = expectedKindByLib.get(libraryId);
    const library = libraries.get(libraryId);
    if (!library) {
      diagnostics.push({
        code: "library-not-found",
        domain: "skill",
        message: t("linkedSkillLibraryDoesNotExist", { libraryId }),
        bookId: book.id,
        libraryId,
        ...(expectedKind ? { expectedKind } : {})
      });
      continue;
    }
    for (const entry of library.entries) {
      pushEntry(library, entry);
    }
  }
  return candidates;
}
