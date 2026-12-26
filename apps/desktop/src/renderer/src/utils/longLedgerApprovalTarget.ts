import {
  longCommitInputCheckpointChapterId,
  type SystemEventEnvelope
} from "@deepwrite/contracts";

type LongLedgerProposalEvent = Extract<
  SystemEventEnvelope,
  { type: "long.ledger_commit_proposal" | "long.ledger_commit_delete_proposal" }
>;

export function longLedgerApprovalTarget(event: LongLedgerProposalEvent) {
  const chapterCardId =
    event.type === "long.ledger_commit_delete_proposal"
      ? event.payload.checkpointChapterCardId
      : longCommitInputCheckpointChapterId(event.payload.input);
  return {
    kind: "long" as const,
    bookId: event.payload.bookId,
    candidates: [
      {
        kind: "chapter-card" as const,
        chapterCardId,
        view: "continuity" as const
      },
      { kind: "root" as const, root: "continuity_ledger" as const }
    ]
  };
}
