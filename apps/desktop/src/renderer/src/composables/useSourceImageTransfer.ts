import { nextTick } from "vue";
import type { BookImageContext } from "./bookImageContext";
import {
  importBookImages,
  transferredFiles,
  warnImageDocumentChanged
} from "../utils/bookImageImport";
import {
  textareaOffsetToMarkdownSource,
  type MarkdownSourceEdit
} from "../utils/bookImageInsertion";

export function useSourceImageTransfer(options: {
  context(): BookImageContext | undefined;
  editable?(): boolean;
  documentKey(): string;
  content(): string;
  applyEdit(edit: MarkdownSourceEdit): void;
}) {
  return async (event: ClipboardEvent | DragEvent) => {
    const input = event.currentTarget;
    const book = options.context()?.book;
    if (
      !book ||
      options.editable?.() === false ||
      !(input instanceof HTMLTextAreaElement) ||
      input.readOnly ||
      input.disabled
    )
      return;
    if (event.type === "dragover") {
      if (
        "dataTransfer" in event &&
        event.dataTransfer?.types.includes("Files")
      )
        event.preventDefault();
      return;
    }
    const files = transferredFiles(event);
    if (!files.length) return;
    event.preventDefault();
    event.stopPropagation();
    const key = options.documentKey();
    const snapshot = options.content();
    const start = textareaOffsetToMarkdownSource(
      snapshot,
      input.selectionStart
    );
    const end = textareaOffsetToMarkdownSource(snapshot, input.selectionEnd);
    const images = await importBookImages(book, files);
    if (!images.length) return;
    const current = options.context()?.book;
    if (
      !input.isConnected ||
      options.editable?.() === false ||
      input.readOnly ||
      input.disabled ||
      key !== options.documentKey() ||
      snapshot !== options.content() ||
      book.projectId !== current?.projectId ||
      book.projectType !== current.projectType
    ) {
      warnImageDocumentChanged();
      return;
    }
    const refs = images
      .map(({ alt, path }) => "![" + alt + "](" + path + ")")
      .join("\n\n");
    const text =
      (start && snapshot[start - 1] !== "\n" ? "\n\n" : "") +
      refs +
      (snapshot[end] === "\n" ? "" : "\n\n");
    options.applyEdit({ start, end, text });
    await nextTick();
    if (input.isConnected && key === options.documentKey()) {
      const offset =
        snapshot.slice(0, start).replace(/\r\n/g, "\n").length + text.length;
      input.focus();
      input.setSelectionRange(offset, offset);
    }
  };
}
