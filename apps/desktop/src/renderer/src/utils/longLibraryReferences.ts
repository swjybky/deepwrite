import { builtinRefineSkillReferenceOption } from "./composerReferences";
import { withWorkGraphSkills } from "./workGraphBuiltinSkills";
import { locale, createScopedTranslator } from "../i18n";
import {
  ATTACHED_CONTEXT_MAX_ITEMS,
  flattenMaterialIdsByKind,
  flattenSkillIdsByKind,
  resolveResourceBindings,
  type CatalogIndexSnapshot,
  type LongBookSummary,
  type LongAgentProfile
} from "@deepwrite/contracts/renderer";
import {
  MATERIAL_KIND_LABELS,
  MATERIAL_STAGE_KINDS,
  SKILL_KIND_LABELS
} from "../data/catalogWorkspace";
import type { ComposerReferenceOption } from "../types/conversation";

const t = createScopedTranslator("workspace.longLibraryReferences");

function catalogAttachmentId(
  domain: "material" | "skill",
  libraryId: string,
  entryId: string
): string {
  return `${domain}:${libraryId}:${entryId}`;
}

export function longSkillReferences(
  snapshot: CatalogIndexSnapshot | null,
  summary: LongBookSummary | null,
  profile: LongAgentProfile | null
): ComposerReferenceOption[] {
  if (!summary) return [];
  const combine = (items: ComposerReferenceOption[]) => [
    builtinRefineSkillReferenceOption(locale.value),
    ...withWorkGraphSkills("long", summary.id, items)
  ];
  if (!snapshot || !profile) return combine([]);
  const libraries = new Map(
    snapshot.skills.map((library) => [library.id, library])
  );
  const spec = resolveResourceBindings(
    flattenSkillIdsByKind(summary.linkedSkillIdsByKind),
    summary.linkedSkillEntries
  );
  const seenEntries = new Set<string>();
  const references: ComposerReferenceOption[] = [];
  const pushEntry = (
    library: CatalogIndexSnapshot["skills"][number],
    entry: CatalogIndexSnapshot["skills"][number]["entries"][number]
  ): boolean => {
    const id = catalogAttachmentId("skill", library.id, entry.id);
    if (entry.contentBytes <= 0 || seenEntries.has(id)) return false;
    seenEntries.add(id);
    references.push({
      id,
      label: `${library.title} · ${entry.title}`,
      detail: t("linkedToThisNovel", {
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

export function longMaterialReferences(
  snapshot: CatalogIndexSnapshot | null,
  summary: LongBookSummary | null,
  profile: LongAgentProfile | null
): ComposerReferenceOption[] {
  if (!snapshot || !summary || !profile) return [];
  const libraries = new Map(
    snapshot.materials.map((library) => [library.id, library])
  );
  const spec = resolveResourceBindings(
    flattenMaterialIdsByKind(summary.linkedMaterialIdsByKind),
    summary.linkedMaterialEntries
  );
  const seenEntries = new Set<string>();
  const references: ComposerReferenceOption[] = [];
  const pushEntry = (
    library: CatalogIndexSnapshot["materials"][number],
    entry: CatalogIndexSnapshot["materials"][number]["entries"][number]
  ) => {
    const entryKind = MATERIAL_STAGE_KINDS[entry.stageId];
    const entryId = catalogAttachmentId("material", library.id, entry.id);
    if (entry.contentBytes <= 0 || seenEntries.has(entryId)) return;
    seenEntries.add(entryId);
    references.push({
      id: entryId,
      label: `${library.title} · ${entry.title}`,
      detail: t("linkedToThisNovel", {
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
