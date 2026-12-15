import {
  BOOK_IMAGE_MAX_BYTES,
  BOOK_IMAGE_MAX_SELECTION,
  type BookImageBookRef,
  type BookImageReference
} from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../api/deepwrite";
import { createScopedTranslator } from "../i18n";
import { wm } from "../i18n/weMedia";
import { uiMessage } from "../ui-feedback";

const t = createScopedTranslator("components.bookImages");

export function transferredFiles(event: ClipboardEvent | DragEvent) {
  const transfer =
    "clipboardData" in event ? event.clipboardData : event.dataTransfer;
  return Array.from(transfer?.files ?? []);
}

export async function importBookImages(
  book: BookImageBookRef,
  files?: readonly File[]
): Promise<BookImageReference[]> {
  const api = deepwriteApi()?.bookImages;
  if (!api) {
    uiMessage.error(t("failed"));
    return [];
  }
  if (
    files &&
    (files.length > BOOK_IMAGE_MAX_SELECTION ||
      files.some((file) => file.size > BOOK_IMAGE_MAX_BYTES))
  ) {
    uiMessage.warning(wm("imageLimits"));
    return [];
  }
  try {
    const result = files
      ? await api.importBuffers({
          book,
          images: await Promise.all(
            files.map(async (file) => ({
              name: file.name || "image.png",
              bytes: new Uint8Array(await file.arrayBuffer())
            }))
          )
        })
      : await api.pick({ book });
    if (result.status === "cancelled") return [];
    if (result.rejected.length) {
      const files = result.rejected
        .map(({ name, code }) =>
          t("rejectedFile", {
            name,
            reason:
              code === "book_image.unsupported_format"
                ? t("unsupported")
                : code === "book_image.too_large"
                  ? t("tooLarge")
                  : code === "book_image.invalid_dimensions"
                    ? t("dimensions")
                    : t("failed")
          })
        )
        .join(t("rejectedSeparator"));
      uiMessage.warning(t("rejected", { files }));
    }
    return result.images;
  } catch {
    uiMessage.error(t("failed"));
    return [];
  }
}
export function warnImageDocumentChanged() {
  uiMessage.warning(t("changed"));
}

export function suggestionCaption(text: string): string | undefined {
  const match =
    /^\[(?:配图建议|Image suggestion)\s*[:：]\s*([^\r\n]+)\]$/iu.exec(
      text.trim()
    );
  return (
    match?.[1]
      ?.split(/[｜|]/u)
      .at(-1)
      ?.trim()
      .replace(/\]/gu, "")
      .slice(0, 200) || undefined
  );
}
