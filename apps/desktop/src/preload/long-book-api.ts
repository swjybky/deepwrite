import type {
  CreateLongBookInput,
  LongApplyLegacySyncInput,
  LongApplyLegacySyncResult,
  LongChooseContinuationImportSourceResult,
  LongChooseLegacySyncSourceResult,
  LongDuplicateBookInput,
  LongImportContinuationInput,
  LongImportContinuationResult,
  LongImportPortableResult,
  LongListBooksResult,
  LongOpenBookInput,
  LongOpenBookResult,
  LongRemoveBookInput,
  LongRemoveBookResult,
  LongRenameBookInput,
  LongUpdateBindingsInput
} from "@deepwrite/contracts";
import { callCommand } from "./command";

export function listLongBooks(): Promise<LongListBooksResult> {
  return callCommand<LongListBooksResult>("long.list");
}

export function createLongBook(
  input: CreateLongBookInput
): Promise<LongOpenBookResult | null> {
  return callCommand<LongOpenBookResult | null>("long.createBook", input);
}

export function duplicateLongBook(
  input: LongDuplicateBookInput
): Promise<LongOpenBookResult> {
  return callCommand<LongOpenBookResult>("long.duplicateBook", input, {
    resourceId: input.bookId
  });
}

export function updateLongBookBindings(
  input: LongUpdateBindingsInput
): Promise<LongOpenBookResult> {
  return callCommand<LongOpenBookResult>("long.updateBindings", input, {
    resourceId: input.bookId
  });
}

export function renameLongBook(
  input: LongRenameBookInput
): Promise<LongOpenBookResult> {
  return callCommand<LongOpenBookResult>("long.rename", input, {
    resourceId: input.bookId
  });
}

export function chooseLegacySyncSource(): Promise<LongChooseLegacySyncSourceResult | null> {
  return callCommand<LongChooseLegacySyncSourceResult | null>(
    "long.chooseLegacySyncSource"
  );
}

export function applyLegacySync(
  input: LongApplyLegacySyncInput
): Promise<LongApplyLegacySyncResult> {
  return callCommand<LongApplyLegacySyncResult>("long.applyLegacySync", input, {
    resourceId: input.bookId
  });
}

export function chooseContinuationImportSource(): Promise<LongChooseContinuationImportSourceResult | null> {
  return callCommand<LongChooseContinuationImportSourceResult | null>(
    "long.chooseContinuationImportSource"
  );
}

export function importContinuationLongBook(
  input: LongImportContinuationInput
): Promise<LongImportContinuationResult | null> {
  return callCommand<LongImportContinuationResult | null>(
    "long.importContinuation",
    input
  );
}

export function importPortableLongBook(): Promise<LongImportPortableResult | null> {
  return callCommand<LongImportPortableResult | null>("long.importPortable");
}

export function openLongBook(
  input: LongOpenBookInput
): Promise<LongOpenBookResult> {
  return callCommand<LongOpenBookResult>("long.open", input, {
    resourceId: input.bookId
  });
}

export function openExistingLongBook(): Promise<LongOpenBookResult | null> {
  return callCommand<LongOpenBookResult | null>("long.openExisting");
}

export function unregisterLongBook(
  input: LongRemoveBookInput
): Promise<LongRemoveBookResult> {
  return callCommand<LongRemoveBookResult>("long.unregister", input, {
    resourceId: input.bookId
  });
}

export function deleteLongBook(
  input: LongRemoveBookInput
): Promise<LongRemoveBookResult> {
  return callCommand<LongRemoveBookResult>("long.delete", input, {
    resourceId: input.bookId
  });
}
