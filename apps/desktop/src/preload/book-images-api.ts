import type { BookImagesApi } from "@deepwrite/contracts";
import { callCommand } from "./command";

export const bookImages: BookImagesApi = {
  pick: (input) =>
    callCommand(
      "bookImages.pick",
      input,
      { resourceId: input.book.projectId },
      "cmd_book_images_pick"
    )
};
