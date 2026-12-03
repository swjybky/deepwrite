import type {
  ConfirmLongBookSourceInput,
  DecompositionSourceConfirmation,
  LongBookAnalysisSavedSourceCatalog,
  LongBookAnalysisSource,
  LongBookAnalysisSourceKind,
  SaveLongBookSourceInput
} from "@deepwrite/contracts";
import { callCommand } from "./command";

export function chooseLongBookAnalysisSource(
  kind: LongBookAnalysisSourceKind
): Promise<LongBookAnalysisSource | null> {
  return callCommand<LongBookAnalysisSource | null>(
    "longBookAnalysis.chooseSource",
    { kind }
  );
}

export function listLongBookAnalysisSources(): Promise<LongBookAnalysisSavedSourceCatalog> {
  return callCommand<LongBookAnalysisSavedSourceCatalog>(
    "longBookAnalysis.listSources"
  );
}

export function loadLongBookAnalysisSource(
  sourceId: string
): Promise<LongBookAnalysisSource> {
  return callCommand<LongBookAnalysisSource>("longBookAnalysis.loadSource", {
    sourceId
  });
}

export function deleteLongBookAnalysisSource(
  sourceId: string
): Promise<string> {
  return callCommand<string>("longBookAnalysis.deleteSource", { sourceId });
}

export function saveLongBookAnalysisSource(
  input: SaveLongBookSourceInput
): Promise<LongBookAnalysisSource> {
  return callCommand<LongBookAnalysisSource>(
    "longBookAnalysis.saveSource",
    input
  );
}

export function confirmLongBookAnalysisSource(
  input: ConfirmLongBookSourceInput
): Promise<DecompositionSourceConfirmation> {
  return callCommand<DecompositionSourceConfirmation>(
    "longBookAnalysis.confirmSource",
    input
  );
}
