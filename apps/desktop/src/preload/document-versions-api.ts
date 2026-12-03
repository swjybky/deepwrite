import type { DocumentVersionsApi } from "@deepwrite/contracts";
import { callCommand } from "./command";

export const versions: DocumentVersionsApi = {
  list: (input) =>
    callCommand("versions.list", input, { resourceId: input.target.bookId }),
  read: (input) =>
    callCommand("versions.read", input, { resourceId: input.target.bookId }),
  restore: (input) =>
    callCommand("versions.restore", input, { resourceId: input.target.bookId })
};
