import type {
  LongResolveConflictsInput,
  LongResolveConflictsResult
} from "@deepwrite/contracts";
import { callCommand } from "./command";

export function resolveLongConflicts(
  input: LongResolveConflictsInput
): Promise<LongResolveConflictsResult> {
  return callCommand<LongResolveConflictsResult>(
    "long.resolveConflicts",
    input,
    {
      resourceId: input.bookId
    }
  );
}
