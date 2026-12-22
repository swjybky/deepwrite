import type {
  CatalogSnapshot,
  LongBookAnalysisPreset,
  MaterialLibrary,
  SkillLibrary
} from "@deepwrite/contracts/renderer";
import {
  MATERIAL_STAGE_LABELS,
  SKILL_STAGE_LABELS
} from "../../data/catalogWorkspace";
import {
  formatMaterialTagBadge,
  formatSkillTagBadge
} from "../../components/librarySharingLabels";

export interface AnalysisTaskOption {
  value: string;
  label: string;
  description?: string;
}

export type AnalysisTargetLibrary = MaterialLibrary | SkillLibrary;

export function compatibleAnalysisLibraries(
  preset: LongBookAnalysisPreset | null,
  snapshot: CatalogSnapshot | null
): AnalysisTargetLibrary[] {
  const output = preset?.output;
  if (!output) return [];
  const libraries =
    output.domain === "material"
      ? (snapshot?.materials ?? [])
      : (snapshot?.skills ?? []);
  return libraries.filter(
    (library) => !library.isBuiltin && !library.isUnbound
  );
}

export function analysisLibraryOption(
  library: AnalysisTargetLibrary
): AnalysisTaskOption {
  return {
    value: library.id,
    label: library.title,
    description:
      "materialKind" in library
        ? formatMaterialTagBadge(library)
        : formatSkillTagBadge(library)
  };
}

export function analysisOutputTypeLabel(
  preset: LongBookAnalysisPreset | null
): string {
  const output = preset?.output;
  if (!output) return "";
  return output.domain === "material"
    ? MATERIAL_STAGE_LABELS[output.stageId]
    : SKILL_STAGE_LABELS[output.stageId];
}
