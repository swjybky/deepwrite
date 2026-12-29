import type {
  CatalogIndexSnapshot,
  CatalogSnapshot,
  DeepWriteApi,
  MysteryBookManifest,
  WorkspaceRuntimeContext
} from "@deepwrite/contracts";
import {
  ATTACHED_CONTEXT_MAX_ITEMS,
  isOnDemandMaterial,
  parseMaterialMarkdown,
  resolveMaterialMetadata,
  resolveResourceBindings
} from "@deepwrite/contracts/renderer";
import { MATERIAL_STAGE_KINDS } from "../../data/catalogWorkspace";
import type { ComposerReferenceOption } from "../../types/conversation";

type AttachedSkills = NonNullable<WorkspaceRuntimeContext["attachedSkills"]>;
type AttachedMaterials = NonNullable<
  WorkspaceRuntimeContext["attachedMaterials"]
>;

const MAX_ATTACHMENT_BODY = 20_000;

export function buildMysteryReferenceOptions(
  indexSnapshot: CatalogIndexSnapshot | CatalogSnapshot | null,
  manifest: MysteryBookManifest | null
): {
  availableSkills: ComposerReferenceOption[];
  availableMaterials: ComposerReferenceOption[];
} {
  if (!manifest || !indexSnapshot) {
    return { availableSkills: [], availableMaterials: [] };
  }
  const skillLibraries = new Map(
    indexSnapshot.skills.map((lib) => [lib.id, lib])
  );
  const materialLibraries = new Map(
    indexSnapshot.materials.map((lib) => [lib.id, lib])
  );
  const skillSpec = resolveResourceBindings(
    manifest.linkedSkillIds,
    manifest.linkedSkillEntries
  );
  const materialSpec = resolveResourceBindings(
    manifest.linkedMaterialIds,
    manifest.linkedMaterialEntries
  );

  const availableSkills: ComposerReferenceOption[] = [];
  const seenSkills = new Set<string>();
  const pushSkill = (
    lib: (CatalogIndexSnapshot | CatalogSnapshot)["skills"][number],
    entry: (
      CatalogIndexSnapshot | CatalogSnapshot
    )["skills"][number]["entries"][number]
  ): boolean => {
    const size =
      "contentBytes" in entry ? entry.contentBytes : entry.body.length;
    const id = `skill:${lib.id}:${entry.id}`;
    if (size <= 0 || seenSkills.has(id)) return false;
    seenSkills.add(id);
    availableSkills.push({
      id,
      label: `${lib.title} · ${entry.title}`,
      detail: lib.skillKind
    });
    return availableSkills.length >= ATTACHED_CONTEXT_MAX_ITEMS;
  };
  for (const [libId, selectedIds] of skillSpec.entryIdsByLibrary.entries()) {
    const lib = skillLibraries.get(libId);
    if (!lib) continue;
    for (const entry of lib.entries) {
      if (!selectedIds.has(entry.id)) continue;
      if (pushSkill(lib, entry)) break;
    }
    if (availableSkills.length >= ATTACHED_CONTEXT_MAX_ITEMS) break;
  }
  if (availableSkills.length < ATTACHED_CONTEXT_MAX_ITEMS) {
    for (const libId of skillSpec.wholeLibraryIds) {
      const lib = skillLibraries.get(libId);
      if (!lib) continue;
      for (const entry of lib.entries) {
        if (pushSkill(lib, entry)) break;
      }
      if (availableSkills.length >= ATTACHED_CONTEXT_MAX_ITEMS) break;
    }
  }

  const availableMaterials: ComposerReferenceOption[] = [];
  const seenMaterials = new Set<string>();
  const pushMaterial = (
    lib: (CatalogIndexSnapshot | CatalogSnapshot)["materials"][number],
    entry: (
      CatalogIndexSnapshot | CatalogSnapshot
    )["materials"][number]["entries"][number]
  ): boolean => {
    const size =
      "contentBytes" in entry ? entry.contentBytes : entry.body.length;
    const id = `material:${lib.id}:${entry.id}`;
    if (size <= 0 || seenMaterials.has(id)) return false;
    seenMaterials.add(id);
    availableMaterials.push({
      id,
      label: `${lib.title} · ${entry.title}`,
      detail: entry.stageId
    });
    return availableMaterials.length >= ATTACHED_CONTEXT_MAX_ITEMS;
  };
  for (const [libId, selectedIds] of materialSpec.entryIdsByLibrary.entries()) {
    const lib = materialLibraries.get(libId);
    if (!lib) continue;
    for (const entry of lib.entries) {
      if (!selectedIds.has(entry.id)) continue;
      if (pushMaterial(lib, entry)) break;
    }
    if (availableMaterials.length >= ATTACHED_CONTEXT_MAX_ITEMS) break;
  }
  if (availableMaterials.length < ATTACHED_CONTEXT_MAX_ITEMS) {
    for (const libId of materialSpec.wholeLibraryIds) {
      const lib = materialLibraries.get(libId);
      if (!lib) continue;
      for (const entry of lib.entries) {
        if (pushMaterial(lib, entry)) break;
      }
      if (availableMaterials.length >= ATTACHED_CONTEXT_MAX_ITEMS) break;
    }
  }

  return { availableSkills, availableMaterials };
}

export async function resolveMysteryAttachedLibraries(
  api: DeepWriteApi | undefined,
  manifest: MysteryBookManifest
): Promise<{
  attachedSkills: AttachedSkills;
  attachedMaterials: AttachedMaterials;
}> {
  const skillSpec = resolveResourceBindings(
    manifest.linkedSkillIds,
    manifest.linkedSkillEntries
  );
  const materialSpec = resolveResourceBindings(
    manifest.linkedMaterialIds,
    manifest.linkedMaterialEntries
  );
  if (
    !api ||
    (skillSpec.wholeLibraryIds.size === 0 &&
      skillSpec.entryIdsByLibrary.size === 0 &&
      materialSpec.wholeLibraryIds.size === 0 &&
      materialSpec.entryIdsByLibrary.size === 0)
  ) {
    return { attachedSkills: [], attachedMaterials: [] };
  }
  const index = await api.catalog.index();

  const skillById = new Map(index.skills.map((lib) => [lib.id, lib]));
  const skillCandidates: Array<{
    lib: CatalogIndexSnapshot["skills"][number];
    entry: CatalogIndexSnapshot["skills"][number]["entries"][number];
  }> = [];
  const seenSkillKeys = new Set<string>();
  const addSkill = (
    lib: CatalogIndexSnapshot["skills"][number],
    entry: CatalogIndexSnapshot["skills"][number]["entries"][number]
  ) => {
    const key = `${lib.id}\u0000${entry.id}`;
    if (entry.contentBytes <= 0 || seenSkillKeys.has(key)) return;
    seenSkillKeys.add(key);
    skillCandidates.push({ lib, entry });
  };
  for (const [libId, selectedIds] of skillSpec.entryIdsByLibrary.entries()) {
    const lib = skillById.get(libId);
    if (!lib) continue;
    for (const entry of lib.entries) {
      if (selectedIds.has(entry.id)) addSkill(lib, entry);
    }
  }
  for (const libId of skillSpec.wholeLibraryIds) {
    const lib = skillById.get(libId);
    if (!lib) continue;
    for (const entry of lib.entries) addSkill(lib, entry);
  }

  const matById = new Map(index.materials.map((lib) => [lib.id, lib]));
  const materialCandidates: Array<{
    lib: CatalogIndexSnapshot["materials"][number];
    entry: CatalogIndexSnapshot["materials"][number]["entries"][number];
    pinned: boolean;
  }> = [];
  const seenMatKeys = new Set<string>();
  const addMaterial = (
    lib: CatalogIndexSnapshot["materials"][number],
    entry: CatalogIndexSnapshot["materials"][number]["entries"][number],
    pinned: boolean
  ) => {
    const key = `${lib.id}\u0000${entry.id}`;
    if (entry.contentBytes <= 0 || seenMatKeys.has(key)) return;
    seenMatKeys.add(key);
    materialCandidates.push({ lib, entry, pinned });
  };
  for (const [libId, selectedIds] of materialSpec.entryIdsByLibrary.entries()) {
    const lib = matById.get(libId);
    if (!lib) continue;
    for (const entry of lib.entries) {
      if (selectedIds.has(entry.id)) addMaterial(lib, entry, true);
    }
  }
  for (const libId of materialSpec.wholeLibraryIds) {
    const lib = matById.get(libId);
    if (!lib) continue;
    for (const entry of lib.entries) addMaterial(lib, entry, false);
  }

  const attachedSkills: AttachedSkills = [];
  const attachedMaterials: AttachedMaterials = [];

  const [skillDocs, materialDocs] = await Promise.all([
    Promise.all(
      skillCandidates.map(({ lib, entry }) =>
        api.catalog
          .readDocument({
            projectId: lib.id,
            target: "document",
            documentId: entry.id
          })
          .then((doc) => ({ lib, entry, body: doc.content }))
          .catch(() => null)
      )
    ),
    Promise.all(
      materialCandidates.map(({ lib, entry, pinned }) =>
        api.catalog
          .readDocument({
            projectId: lib.id,
            target: "document",
            documentId: entry.id
          })
          .then((doc) => ({ lib, entry, pinned, body: doc.content }))
          .catch(() => null)
      )
    )
  ]);

  for (const item of skillDocs) {
    if (!item || !item.body.trim()) continue;
    attachedSkills.push({
      id: `skill:${item.lib.id}:${item.entry.id}`,
      title: `${item.lib.title} · ${item.entry.title}`,
      content: item.body.slice(0, MAX_ATTACHMENT_BODY),
      source: "attached-skill",
      kind: item.lib.skillKind
    });
    if (attachedSkills.length >= ATTACHED_CONTEXT_MAX_ITEMS) break;
  }

  for (const item of materialDocs) {
    if (
      !item ||
      !item.body.trim() ||
      (!item.pinned && isOnDemandMaterial(item.body))
    ) {
      continue;
    }
    const parsed = parseMaterialMarkdown(item.body);
    const metadata = resolveMaterialMetadata({
      id: item.entry.id,
      title: item.entry.title,
      content: parsed.body
    });
    attachedMaterials.push({
      id: `material:${item.lib.id}:${item.entry.id}`,
      title: `${item.lib.title} · ${item.entry.title}`,
      content: item.body.slice(0, MAX_ATTACHMENT_BODY),
      metadata,
      source: "attached-material",
      kind:
        MATERIAL_STAGE_KINDS[item.entry.stageId] ??
        (item.lib.materialKind === "mixed" ? "other" : item.lib.materialKind)
    });
    if (attachedMaterials.length >= ATTACHED_CONTEXT_MAX_ITEMS) break;
  }

  return { attachedSkills, attachedMaterials };
}
