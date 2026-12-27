import {
  MANUAL_REVISION_DIRECTORY_NAME,
  MANUAL_REVISION_SCHEMA_VERSION,
  PublicManualRevisionRecordSchema,
  type ManualRevisionRecord,
  type PublicManualRevisionRecord
} from "@deepwrite/contracts";
import { computeManualRevisionStats } from "@deepwrite/shared";
import { sha256Hex } from "@deepwrite/shared/node";

/** Null when no change of the record takes part in distillation. */
export function toPublicRecord(
  record: ManualRevisionRecord
): PublicManualRevisionRecord | null {
  const changes = record.changes.filter((change) => change.included);
  if (!changes.length) return null;
  const { id, title, overallNote, savedAt } = record;
  return PublicManualRevisionRecordSchema.parse({
    id,
    title,
    overallNote,
    savedAt,
    changes: changes.map(
      ({ included: _included, coarse: _coarse, ...change }) => change
    )
  });
}

/**
 * Fills in what the public form leaves out, ready for the target book to adopt.
 * The full texts are unknown, so the hashes cover the published passages.
 */
export function fromPublicRecord(record: PublicManualRevisionRecord) {
  const changes = record.changes.map((change) => ({
    ...change,
    included: true,
    coarse: change.kind === "coarse"
  }));
  const hash = (side: "before" | "after") =>
    sha256Hex(changes.map((change) => change[side]).join("\n"));
  return {
    ...record,
    schemaVersion: MANUAL_REVISION_SCHEMA_VERSION,
    fileName: `${MANUAL_REVISION_DIRECTORY_NAME}/${record.id}.md`,
    // Adoption replaces the target and names the source in the title.
    targetKey: "",
    documentTitle: "",
    documentPath: [],
    startedAt: record.savedAt,
    beforeSha256: hash("before"),
    afterSha256: hash("after"),
    stats: computeManualRevisionStats(changes),
    fullTextAvailable: false,
    changes
  };
}
