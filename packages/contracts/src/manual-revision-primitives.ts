import type { DocumentVersionTarget } from "./document-versions";
import { mysteryDocumentTargetKey } from "./renderer-primitives";

export { MANUAL_REVISION_CONTEXT_LIMIT } from "@deepwrite/shared";
export const MANUAL_REVISION_SCHEMA_VERSION = 1;
export const MANUAL_REVISION_DIRECTORY_NAME = "manual-revisions";
export const MANUAL_REVISION_EXPERIENCE_FILE_NAME = "distilled-experience.md";
export const MANUAL_REVISION_EXPERIENCE_PATH = `${MANUAL_REVISION_DIRECTORY_NAME}/${MANUAL_REVISION_EXPERIENCE_FILE_NAME}`;
export const MANUAL_REVISION_MAX_RECORDS_PER_BOOK = 200;
export const MANUAL_REVISION_WARN_THRESHOLD = 180;
export const MANUAL_REVISION_REASON_LIMIT = 1_000;
export const MANUAL_REVISION_OVERALL_NOTE_LIMIT = 2_000;
export const MANUAL_REVISION_ANALYSIS_CHAR_BUDGET = 60_000;
export const MANUAL_REVISION_WORKSPACES = [
  "short",
  "script",
  "wemedia",
  "academic",
  "long",
  "mystery"
] as const;

export function manualRevisionTargetKey(target: DocumentVersionTarget): string {
  const id =
    target.workspace === "catalog"
      ? target.documentId
      : target.workspace === "long"
        ? target.fileId
        : target.targetKey;
  return `${target.workspace}:${target.bookId}:${id}`;
}

export function isSupportedManualRevisionTarget(
  target: DocumentVersionTarget
): boolean {
  if (target.workspace === "mystery")
    return (
      target.target.kind !== "agents_md" &&
      target.targetKey === mysteryDocumentTargetKey(target.target)
    );
  if (target.workspace !== "catalog" && target.workspace !== "long")
    return false;
  if (
    target.workspace === "long" &&
    (target.fileId === "file_long-workspace-index" ||
      target.fileId.endsWith(":ledger") ||
      target.fileId.startsWith("file_world_migration-evidence-"))
  )
    return false;
  const id = target.workspace === "catalog" ? target.documentId : target.fileId;
  return !/(?:^|[:/])(?:character-state|academic-card|reference[-_]card|agents(?:_md|\.md)|distilled-experience\.md|library|subagent|read-only|index\.json)(?:$|[:/])/iu.test(
    id
  );
}
