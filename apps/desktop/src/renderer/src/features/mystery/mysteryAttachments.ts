import { locale } from "../../i18n";
import { builtinRefineSkillReferenceOption } from "../../utils/composerReferences";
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
  resolveMaterialMetadata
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
  if (!manifest) {
    return { availableSkills: [], availableMaterials: [] };
  }
  const builtin = builtinRefineSkillReferenceOption(locale.value);
  if (!indexSnapshot)
    return { availableSkills: [builtin], availableMaterials: [] };
  const skillLibraries = new Map(
    indexSnapshot.skills.map((lib) => [lib.id, lib])
  );
  const materialLibraries = new Map(
    indexSnapshot.materials.map((lib) => [lib.id, lib])
  );

  const availableSkills: ComposerReferenceOption[] = [];
  for (const libId of manifest.linkedSkillIds) {
    const lib = skillLibraries.get(libId);
    if (!lib) continue;
    for (const entry of lib.entries) {
      const size =
        "contentBytes" in entry ? entry.contentBytes : entry.body.length;
      if (size <= 0) continue;
      availableSkills.push({
        id: `skill:${lib.id}:${entry.id}`,
        label: `${lib.title} · ${entry.title}`,
        detail: lib.skillKind
      });
      if (availableSkills.length >= ATTACHED_CONTEXT_MAX_ITEMS) break;
    }
    if (availableSkills.length >= ATTACHED_CONTEXT_MAX_ITEMS) break;
  }

  const availableMaterials: ComposerReferenceOption[] = [];
  for (const libId of manifest.linkedMaterialIds) {
    const lib = materialLibraries.get(libId);
    if (!lib) continue;
    for (const entry of lib.entries) {
      const size =
        "contentBytes" in entry ? entry.contentBytes : entry.body.length;
      if (size <= 0) continue;
      availableMaterials.push({
        id: `material:${lib.id}:${entry.id}`,
        label: `${lib.title} · ${entry.title}`,
        detail: entry.stageId
      });
      if (availableMaterials.length >= ATTACHED_CONTEXT_MAX_ITEMS) break;
    }
    if (availableMaterials.length >= ATTACHED_CONTEXT_MAX_ITEMS) break;
  }

  return { availableSkills: [builtin, ...availableSkills], availableMaterials };
}

export async function resolveMysteryAttachedLibraries(
  api: DeepWriteApi | undefined,
  manifest: MysteryBookManifest
): Promise<{
  attachedSkills: AttachedSkills;
  attachedMaterials: AttachedMaterials;
}> {
  if (
    !api ||
    (manifest.linkedSkillIds.length === 0 &&
      manifest.linkedMaterialIds.length === 0)
  ) {
    return { attachedSkills: [], attachedMaterials: [] };
  }
  const index = await api.catalog.index();

  const skillById = new Map(index.skills.map((lib) => [lib.id, lib]));
  const skillCandidates: Array<{
    lib: CatalogIndexSnapshot["skills"][number];
    entry: CatalogIndexSnapshot["skills"][number]["entries"][number];
  }> = [];
  for (const libId of manifest.linkedSkillIds) {
    const lib = skillById.get(libId);
    if (!lib) continue;
    for (const entry of lib.entries) {
      if (entry.contentBytes <= 0) continue;
      skillCandidates.push({ lib, entry });
    }
  }

  const matById = new Map(index.materials.map((lib) => [lib.id, lib]));
  const materialCandidates: Array<{
    lib: CatalogIndexSnapshot["materials"][number];
    entry: CatalogIndexSnapshot["materials"][number]["entries"][number];
  }> = [];
  for (const libId of manifest.linkedMaterialIds) {
    const lib = matById.get(libId);
    if (!lib) continue;
    for (const entry of lib.entries) {
      if (entry.contentBytes <= 0) continue;
      materialCandidates.push({ lib, entry });
    }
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
      materialCandidates.map(({ lib, entry }) =>
        api.catalog
          .readDocument({
            projectId: lib.id,
            target: "document",
            documentId: entry.id
          })
          .then((doc) => ({ lib, entry, body: doc.content }))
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
    if (!item || !item.body.trim() || isOnDemandMaterial(item.body)) continue;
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
