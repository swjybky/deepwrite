import { nativeText } from "./native-i18n";
import {
  ensureManuscriptExtension,
  sanitizeManuscriptFileName
} from "./manuscript-export-common";
import { writeFile } from "node:fs/promises";
import { dialog, type BrowserWindow, type SaveDialogOptions } from "electron";
import {
  ExportShortManuscriptInputSchema,
  ExportShortManuscriptResultSchema,
  type ExportShortManuscriptInput,
  type ExportShortManuscriptResult,
  type ShortManuscriptExportFormat
} from "@deepwrite/contracts";
import { buildDocx } from "./short-manuscript-docx";
import { buildEpub } from "./short-manuscript-epub";
import {
  textWithImagePlaceholders,
  loadManuscriptImages,
  type ManuscriptImageAssets
} from "./manuscript-export-images";
import type { BookImageExportLoader } from "./book-images/export-assets";
import {
  loadMarkdownImages,
  markdownHeading,
  markdownWithImages,
  writeMarkdownWithAssets
} from "./manuscript-markdown";

export { buildDocx, buildEpub };

function isCompactShortManuscript(
  input: Pick<ExportShortManuscriptInput, "book" | "bodyTextFormat">
): boolean {
  return (
    input.book.projectType === "short" &&
    (input.bodyTextFormat === "flush-compact" ||
      input.bodyTextFormat === "indent-compact")
  );
}

export function buildTxt(input: ExportShortManuscriptInput): Buffer {
  const validated = ExportShortManuscriptInputSchema.parse({
    ...input,
    format: "txt"
  });
  const compact = isCompactShortManuscript(validated);
  const content = [
    `《${validated.title}》`,
    ...validated.sections.flatMap((section) => {
      const body = textWithImagePlaceholders(section.content).trim();
      if (validated.book.projectType === "wemedia") return [body];
      return compact
        ? [body ? `${section.title}\n${body}` : section.title]
        : [section.title, body];
    })
  ].join("\n\n");
  return Buffer.from(`\ufeff${content}\n`, "utf8");
}

export function buildShortManuscriptFile(
  input: ExportShortManuscriptInput,
  assets?: ManuscriptImageAssets
): Buffer {
  const validated = ExportShortManuscriptInputSchema.parse(input);
  if (validated.format === "docx") return buildDocx(validated, assets);
  if (validated.format === "epub") return buildEpub(validated, assets);
  if (validated.format === "md") {
    return Buffer.from(
      buildShortMarkdown(validated, assets, "./images"),
      "utf8"
    );
  }
  return buildTxt(validated);
}

function buildShortMarkdown(
  input: ExportShortManuscriptInput,
  assets: ManuscriptImageAssets | undefined,
  assetFolderLink: string
): string {
  const compact = isCompactShortManuscript(input);
  const parts = [markdownHeading(1, input.title)];
  for (const section of input.sections) {
    const content = markdownWithImages(
      section.content,
      assets,
      assetFolderLink
    );
    if (compact) {
      const heading = markdownHeading(2, section.title);
      const body = content.trim()
        ? content.replace(/^(?:[ \t]*\n)+|\n+$/gu, "")
        : "";
      parts.push(body ? `${heading}\n${body}` : heading);
      continue;
    }
    if (input.book.projectType !== "wemedia")
      parts.push(markdownHeading(2, section.title));
    if (content.trim()) parts.push(content.replace(/\n+$/u, ""));
  }
  return `${parts.join("\n\n")}\n`;
}

export function safeManuscriptFileName(title: string): string {
  return sanitizeManuscriptFileName(title, {
    fallback: "短篇正文",
    maxLength: 80
  });
}

function ensureFormatExtension(
  filePath: string,
  format: ShortManuscriptExportFormat
): string {
  return ensureManuscriptExtension(filePath, format, [
    ".docx",
    ".txt",
    ".epub",
    ".md"
  ]);
}

function formatDialog(): Record<
  ShortManuscriptExportFormat,
  Pick<SaveDialogOptions, "title" | "filters">
> {
  return {
    docx: {
      title: nativeText("exportDocx"),
      filters: [{ name: nativeText("wordDocument"), extensions: ["docx"] }]
    },
    txt: {
      title: nativeText("exportTxt"),
      filters: [{ name: nativeText("textDocument"), extensions: ["txt"] }]
    },
    epub: {
      title: nativeText("exportEpub"),
      filters: [{ name: nativeText("epubBook"), extensions: ["epub"] }]
    },
    md: {
      title: nativeText("exportMarkdown"),
      filters: [{ name: nativeText("markdownDocument"), extensions: ["md"] }]
    }
  };
}

export async function exportShortManuscript(
  window: BrowserWindow,
  rawInput: ExportShortManuscriptInput,
  loadImages?: BookImageExportLoader
): Promise<ExportShortManuscriptResult> {
  const input = ExportShortManuscriptInputSchema.parse(rawInput);
  const selection = await dialog.showSaveDialog(window, {
    ...formatDialog()[input.format],
    buttonLabel: nativeText("export"),
    defaultPath: `${safeManuscriptFileName(input.title)}-正文.${input.format}`,
    properties: ["createDirectory", "showOverwriteConfirmation"]
  });
  if (selection.canceled || !selection.filePath) {
    return ExportShortManuscriptResultSchema.parse({ status: "cancelled" });
  }
  const filePath = ensureFormatExtension(selection.filePath, input.format);
  const loadAssets =
    input.format === "md" ? loadMarkdownImages : loadManuscriptImages;
  // TXT only writes placeholders, so it never reads or limits image bytes.
  const { assets, missingImages } =
    input.format === "txt"
      ? { assets: new Map(), missingImages: 0 }
      : await loadAssets(
          input.book,
          input.sections.map((section) => section.content),
          loadImages
        );
  if (input.format === "md") {
    await writeMarkdownWithAssets(filePath, assets, (link) =>
      buildShortMarkdown(input, assets, link)
    );
  } else {
    await writeFile(filePath, buildShortManuscriptFile(input, assets));
  }
  return ExportShortManuscriptResultSchema.parse({
    status: "saved",
    filePath,
    missingImages
  });
}
