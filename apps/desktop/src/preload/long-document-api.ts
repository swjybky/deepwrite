import type {
  LongApplyOperationsInput,
  LongApplyOperationsResult,
  LongCommitChapterInput,
  LongCommitChapterResult,
  LongDeleteLedgerCommitInput,
  LongDeleteLedgerCommitResult,
  LongOpenBookInput,
  LongPreviewOperationsInput,
  LongPreviewOperationsResult,
  LongReadAgentsMdInput,
  LongReadAgentsMdResult,
  LongReadDocumentInput,
  LongReadDocumentResult,
  LongRestoreOperationsInput,
  LongRestoreOperationsResult,
  LongSearchInput,
  LongSearchResult,
  LongWorkspaceIndexResult,
  LongWriteAgentsMdInput,
  LongWriteAgentsMdResult,
  LongWriteChapterInput,
  LongWriteChapterResult,
  LongWriteDocumentInput,
  LongWriteDocumentResult
} from "@deepwrite/contracts";
import { callCommand } from "./command";

export function getLongWorkspaceIndex(
  input: LongOpenBookInput
): Promise<LongWorkspaceIndexResult> {
  return callCommand<LongWorkspaceIndexResult>(
    "long.getWorkspaceIndex",
    input,
    {
      resourceId: input.bookId
    }
  );
}

export function readLongDocument(
  input: LongReadDocumentInput
): Promise<LongReadDocumentResult> {
  return callCommand<LongReadDocumentResult>("long.readDocument", input, {
    resourceId: input.bookId
  });
}

export function writeLongDocument(
  input: LongWriteDocumentInput
): Promise<LongWriteDocumentResult> {
  return callCommand<LongWriteDocumentResult>("long.writeDocument", input, {
    resourceId: input.bookId
  });
}

export function readLongAgentsMd(
  input: LongReadAgentsMdInput
): Promise<LongReadAgentsMdResult> {
  return callCommand<LongReadAgentsMdResult>("long.readAgentsMd", input, {
    resourceId: input.bookId
  });
}

export function writeLongAgentsMd(
  input: LongWriteAgentsMdInput
): Promise<LongWriteAgentsMdResult> {
  return callCommand<LongWriteAgentsMdResult>("long.writeAgentsMd", input, {
    resourceId: input.bookId
  });
}

export function previewLongOperations(
  input: LongPreviewOperationsInput
): Promise<LongPreviewOperationsResult> {
  return callCommand<LongPreviewOperationsResult>(
    "long.previewOperations",
    input,
    {
      resourceId: input.bookId
    }
  );
}

export function applyLongOperations(
  input: LongApplyOperationsInput
): Promise<LongApplyOperationsResult> {
  return callCommand<LongApplyOperationsResult>("long.applyOperations", input, {
    resourceId: input.bookId
  });
}

export function restoreLongOperations(
  input: LongRestoreOperationsInput
): Promise<LongRestoreOperationsResult> {
  return callCommand<LongRestoreOperationsResult>(
    "long.restoreOperations",
    input,
    {
      resourceId: input.bookId
    }
  );
}

export function writeLongChapter(
  input: LongWriteChapterInput
): Promise<LongWriteChapterResult> {
  return callCommand<LongWriteChapterResult>("long.writeChapter", input, {
    resourceId: input.bookId
  });
}

export function commitLongChapter(
  input: LongCommitChapterInput
): Promise<LongCommitChapterResult> {
  return callCommand<LongCommitChapterResult>("long.commitChapter", input, {
    resourceId: input.bookId
  });
}

export function deleteLongLedgerCommit(
  input: LongDeleteLedgerCommitInput
): Promise<LongDeleteLedgerCommitResult> {
  return callCommand<LongDeleteLedgerCommitResult>(
    "long.deleteLedgerCommit",
    input,
    {
      resourceId: input.bookId
    }
  );
}

export function searchLongDocuments(
  input: LongSearchInput
): Promise<LongSearchResult> {
  return callCommand<LongSearchResult>("long.search", input, {
    resourceId: input.bookId
  });
}
