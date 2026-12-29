import {
  MATERIAL_KINDS,
  SKILL_KINDS,
  resolveResourceBindings,
  withOptionalResourceEntryBindings,
  type LongBookSummary,
  type CatalogSnapshot,
  type LongAgentProfile
} from "@deepwrite/contracts/renderer";
import {
  buildLibraryAttachments,
  type LibraryAttachmentBuildResult
} from "./libraryAttachments";
import type { WorkspaceDocument } from "../types/workspace";

type LongReadableAttachments = Pick<
  LibraryAttachmentBuildResult,
  "attachedSkills" | "attachedMaterials"
>;

export function buildLongLibraryAttachmentsForProfile(
  summary: LongBookSummary,
  snapshot: CatalogSnapshot,
  _profile: LongAgentProfile
): LibraryAttachmentBuildResult {
  return buildLibraryAttachments(snapshot, {
    id: summary.id,
    bookType: "long",
    linkedMaterialIdsByKind: {
      character: [...summary.linkedMaterialIdsByKind.character],
      gimmick: [...summary.linkedMaterialIdsByKind.gimmick],
      plot: [...summary.linkedMaterialIdsByKind.plot],
      draft: [...summary.linkedMaterialIdsByKind.draft],
      other: [...summary.linkedMaterialIdsByKind.other]
    },
    linkedSkillIdsByKind: {
      general: [...summary.linkedSkillIdsByKind.general],
      plot: [...summary.linkedSkillIdsByKind.plot],
      style: [...summary.linkedSkillIdsByKind.style],
      other: [...summary.linkedSkillIdsByKind.other]
    },
    ...withOptionalResourceEntryBindings(
      summary.linkedMaterialEntries,
      summary.linkedSkillEntries
    )
  });
}

export function filterLongReadableAttachmentsForProfile(
  attachments: LibraryAttachmentBuildResult,
  _profile: LongAgentProfile
): LongReadableAttachments {
  return {
    attachedSkills: [...attachments.attachedSkills],
    attachedMaterials: [...attachments.attachedMaterials]
  };
}

export function buildLongReadableAttachmentsForProfile(
  summary: LongBookSummary,
  snapshot: CatalogSnapshot | null,
  profile: LongAgentProfile
): LongReadableAttachments {
  if (!snapshot) {
    return {
      attachedSkills: [],
      attachedMaterials: []
    };
  }
  return filterLongReadableAttachmentsForProfile(
    buildLongLibraryAttachmentsForProfile(summary, snapshot, profile),
    profile
  );
}

export function longCatalogContextDocuments(
  summary: LongBookSummary,
  _profile: LongAgentProfile,
  documents: readonly WorkspaceDocument[]
): WorkspaceDocument[] {
  const materialSpec = resolveResourceBindings(
    MATERIAL_KINDS.flatMap((kind) => summary.linkedMaterialIdsByKind[kind]),
    summary.linkedMaterialEntries
  );
  const skillSpec = resolveResourceBindings(
    SKILL_KINDS.flatMap((kind) => summary.linkedSkillIdsByKind[kind]),
    summary.linkedSkillEntries
  );
  // Filtering the source array preserves the context ordering used by
  // previous sends; gathering from per-library buckets would reorder it.
  return documents.filter((document) => {
    const libraryId = document.libraryId;
    if (!libraryId) return false;
    const spec = document.domain === "skill" ? skillSpec : materialSpec;
    if (spec.wholeLibraryIds.has(libraryId)) return true;
    const selectedEntries = spec.entryIdsByLibrary.get(libraryId);
    if (!selectedEntries) return false;
    return Boolean(
      document.catalogEntryId && selectedEntries.has(document.catalogEntryId)
    );
  });
}
