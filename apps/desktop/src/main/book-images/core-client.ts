import type { BookImageBookRef } from "@deepwrite/contracts";
import { sendCoreCommand, type CoreCommandExecutor } from "../core-client";

export type BookImageCore = CoreCommandExecutor;

export function bookImageCore(
  core: BookImageCore,
  type: "bookImages.write" | "bookImages.resolve",
  payload: unknown,
  book: BookImageBookRef
): Promise<unknown> {
  return sendCoreCommand(core, {
    idPrefix: "cmd_book_image_core",
    type,
    payload,
    resourceId: book.projectId,
    onRejected: (error) => {
      throw error;
    }
  });
}
