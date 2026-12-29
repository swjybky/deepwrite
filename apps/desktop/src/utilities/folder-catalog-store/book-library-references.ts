import type {
  CatalogSnapshot,
  LinkedResourceEntriesByLibraryInput,
  UpdateBookInput
} from "@deepwrite/contracts";

type LibrarySnapshotEntry = {
  id: string;
  isUnbound?: boolean | undefined;
  entries: ReadonlyArray<{ id: string }>;
};

function assertResourceEntryReferences(
  bookLabel: string,
  bookTitle: string,
  domainLabel: "素材" | "技能",
  rawEntries: LinkedResourceEntriesByLibraryInput | undefined,
  libraries: readonly LibrarySnapshotEntry[],
  existingEntries?: Readonly<Record<string, readonly string[]>>
): void {
  if (!rawEntries) return;
  const byId = new Map(libraries.map((lib) => [lib.id, lib]));
  for (const [libraryId, entryIds] of Object.entries(rawEntries)) {
    if (!entryIds || entryIds.length === 0) continue;
    const existingSet = new Set(existingEntries?.[libraryId] ?? []);
    const library = byId.get(libraryId);
    if (!library) {
      // Allow retaining or removing already-dangling entries during edits.
      if (entryIds.every((entryId) => existingSet.has(entryId))) continue;
      throw new Error(
        `${bookLabel}「${bookTitle}」关联了不存在的${domainLabel}库：${libraryId}`
      );
    }
    const availableEntryIds = new Set(library.entries.map((entry) => entry.id));
    for (const entryId of entryIds) {
      if (!availableEntryIds.has(entryId) && !existingSet.has(entryId)) {
        throw new Error(
          `${bookLabel}「${bookTitle}」关联了不存在的${domainLabel}条目：${libraryId}/${entryId}`
        );
      }
    }
  }
}

/** Validate the binding domains explicitly supplied by a creation or update. */
export function assertBookLibraryReferences(
  book: Pick<
    UpdateBookInput,
    | "linkedMaterialIdsByKind"
    | "linkedSkillIdsByKind"
    | "linkedMaterialEntries"
    | "linkedSkillEntries"
  > & { title: string },
  snapshot: Pick<CatalogSnapshot, "materials" | "skills">,
  existing?: {
    linkedMaterialEntries?:
      Readonly<Record<string, readonly string[]>> | undefined;
    linkedSkillEntries?:
      Readonly<Record<string, readonly string[]>> | undefined;
  }
): void {
  const materials = new Map(
    snapshot.materials
      .filter((item) => !item.isUnbound)
      .map((material) => [material.id, material])
  );
  const skills = new Map(
    snapshot.skills
      .filter((item) => !item.isUnbound)
      .map((skill) => [skill.id, skill])
  );
  for (const materialIds of Object.values(book.linkedMaterialIdsByKind ?? {})) {
    for (const materialId of materialIds ?? []) {
      if (!materials.has(materialId)) {
        throw new Error(
          `书籍「${book.title}」关联了不存在的素材库：${materialId}`
        );
      }
    }
  }
  for (const skillIds of Object.values(book.linkedSkillIdsByKind ?? {})) {
    for (const skillId of skillIds ?? []) {
      if (!skills.has(skillId)) {
        throw new Error(
          `书籍「${book.title}」绑定了不存在的技能库：${skillId}`
        );
      }
    }
  }
  assertResourceEntryReferences(
    "书籍",
    book.title,
    "素材",
    book.linkedMaterialEntries,
    snapshot.materials,
    existing?.linkedMaterialEntries
  );
  assertResourceEntryReferences(
    "书籍",
    book.title,
    "技能",
    book.linkedSkillEntries,
    snapshot.skills,
    existing?.linkedSkillEntries
  );
}

export function assertAcademicBookLibraryReferences(
  book: {
    title: string;
    linkedMaterialIds?: readonly string[] | undefined;
    linkedSkillIds?: readonly string[] | undefined;
    linkedMaterialEntries?: LinkedResourceEntriesByLibraryInput | undefined;
    linkedSkillEntries?: LinkedResourceEntriesByLibraryInput | undefined;
  },
  snapshot: Pick<CatalogSnapshot, "materials" | "skills">,
  existing?: {
    linkedMaterialEntries?:
      Readonly<Record<string, readonly string[]>> | undefined;
    linkedSkillEntries?:
      Readonly<Record<string, readonly string[]>> | undefined;
  }
): void {
  const materials = new Map(
    snapshot.materials
      .filter((item) => !item.isUnbound)
      .map((material) => [material.id, material])
  );
  const skills = new Map(
    snapshot.skills
      .filter((item) => !item.isUnbound)
      .map((skill) => [skill.id, skill])
  );
  for (const materialId of book.linkedMaterialIds ?? []) {
    if (!materials.has(materialId)) {
      throw new Error(
        `学术作品「${book.title}」关联了不存在的素材库：${materialId}`
      );
    }
  }
  for (const skillId of book.linkedSkillIds ?? []) {
    if (!skills.has(skillId)) {
      throw new Error(
        `学术作品「${book.title}」绑定了不存在的技能库：${skillId}`
      );
    }
  }
  assertResourceEntryReferences(
    "学术作品",
    book.title,
    "素材",
    book.linkedMaterialEntries,
    snapshot.materials,
    existing?.linkedMaterialEntries
  );
  assertResourceEntryReferences(
    "学术作品",
    book.title,
    "技能",
    book.linkedSkillEntries,
    snapshot.skills,
    existing?.linkedSkillEntries
  );
}
