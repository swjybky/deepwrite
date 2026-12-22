import type {
  LongWorkspaceFileReference,
  LongWorkspaceIndexSnapshot
} from "@deepwrite/contracts";

/**
 * Returns every Markdown file owned by the character-design index.
 * The stage overview is listed before per-character documents.
 */
export function longCharacterFiles(
  index: Pick<
    LongWorkspaceIndexSnapshot,
    "characterOverview" | "characterFiles"
  >
): LongWorkspaceFileReference[] {
  return [
    ...(index.characterOverview ? [index.characterOverview] : []),
    ...index.characterFiles.flatMap((entry) => [
      entry.coreProfile,
      entry.relationships
    ])
  ];
}
