import { dialog, type BrowserWindow } from "electron";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  ExportLongManuscriptInputSchema,
  ExportLongManuscriptResultSchema,
  type ExportLongManuscriptInput,
  type ExportLongManuscriptResult
} from "@deepwrite/contracts";
import { parseChapterNumber } from "@deepwrite/shared";
import { availableExportPath } from "./export-file-paths";
import { nativeText } from "./native-i18n";
import { buildDocxDocument } from "./short-manuscript-docx";
import { buildEpubDocument } from "./short-manuscript-epub";
import {
  ensureManuscriptExtension,
  sanitizeManuscriptFileName
} from "./manuscript-export-common";
import {
  loadManuscriptImages,
  manuscriptImagesForFile,
  textWithImagePlaceholders,
  type ManuscriptImageAssets
} from "./manuscript-export-images";
import type { BookImageExportLoader } from "./book-images/export-assets";
import {
  loadMarkdownImages,
  markdownHeading,
  markdownWithImages,
  writeMarkdownWithAssets
} from "./manuscript-markdown";

export function safeLongExportName(label: string, fallback = "未命名"): string {
  return sanitizeManuscriptFileName(label, {
    fallback,
    maxLength: 120,
    avoidWindowsReserved: true
  });
}

export async function writeLongManuscriptExport(
  parentDirectory: string,
  rawInput: ExportLongManuscriptInput,
  assets?: ManuscriptImageAssets
): Promise<{ directoryPath: string; fileCount: number }> {
  const input = ExportLongManuscriptInputSchema.parse(rawInput);
  const directoryBase = join(
    parentDirectory,
    `${safeLongExportName(input.title, "长篇")}-导出`
  );
  const directoryPath = await availableExportPath(
    directoryBase,
    "",
    "导出目录中存在过多同名文件，请更换导出位置。"
  );
  await mkdir(directoryPath, { recursive: false });
  const format = input.format ?? "txt";
  const extension = `.${format}`;
  const embedImages = format === "docx" || format === "epub";

  try {
    if (!embedImages && assets?.size) {
      await mkdir(join(directoryPath, "images"));
      for (const [path, asset] of assets) {
        await writeFile(join(directoryPath, path), asset.bytes, { flag: "wx" });
      }
    }
    const usedRelativePaths = new Set<string>();
    for (const file of input.files) {
      const directories = file.path
        .slice(0, -1)
        .map((segment) => safeLongExportName(segment));
      const title = file.path.at(-1)!;
      const filename = safeLongExportName(title);
      const parentPath = join(directoryPath, ...directories);
      await mkdir(parentPath, { recursive: true });

      const relativeBase = join(...directories, filename).toLocaleLowerCase();
      let suffix = 1;
      let relativeKey = `${relativeBase}${extension}`;
      while (usedRelativePaths.has(relativeKey)) {
        suffix += 1;
        relativeKey = `${relativeBase} (${suffix})${extension}`;
      }
      usedRelativePaths.add(relativeKey);
      const targetBase = join(
        parentPath,
        suffix === 1 ? filename : `${filename} (${suffix})`
      );
      if (embedImages) {
        const images = manuscriptImagesForFile(file.content, assets);
        const bytes =
          format === "epub"
            ? buildEpubDocument(
                title,
                [{ title, content: file.content }],
                images
              )
            : buildDocxDocument(title, [{ content: file.content }], images, {
                compress: true
              });
        await writeFile(`${targetBase}${extension}`, bytes);
        continue;
      }
      const content =
        format === "md"
          ? markdownWithImages(
              file.content,
              assets,
              `${"../".repeat(directories.length)}images`
            )
          : `\ufeff${textWithImagePlaceholders(file.content, assets, true)}`;
      await writeFile(`${targetBase}${extension}`, content, "utf8");
    }

    return { directoryPath, fileCount: input.files.length };
  } catch (error) {
    await rm(directoryPath, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 20
    });
    throw error;
  }
}

export function combinedLongManuscriptText(
  rawInput: ExportLongManuscriptInput
): string {
  const input = ExportLongManuscriptInputSchema.parse(rawInput);
  const parts = [input.title];
  let section = "";
  for (const file of input.files) {
    const [nextSection = "", ...labels] = file.path;
    if (nextSection !== section) {
      section = nextSection;
      parts.push(`【${section}】`);
    }
    parts.push(`〔${labels.join(" / ")}〕`);
    const content = textWithImagePlaceholders(file.content);
    if (content.trim()) parts.push(content.trimEnd());
  }
  return `\ufeff${parts.join("\n\n")}\n`;
}

function combinedLongManuscriptMarkdown(
  input: ExportLongManuscriptInput,
  assets: ManuscriptImageAssets,
  assetFolderLink: string
): string {
  const parts = [markdownHeading(1, input.title)];
  let section = "";
  for (const file of input.files) {
    const [nextSection = "", ...labels] = file.path;
    if (nextSection !== section) {
      section = nextSection;
      parts.push(markdownHeading(2, section));
    }
    parts.push(markdownHeading(3, labels.join(" / ")));
    const content = markdownWithImages(file.content, assets, assetFolderLink);
    if (content.trim()) parts.push(content.replace(/\n+$/u, ""));
  }
  return `${parts.join("\n\n")}\n`;
}

function wordChapterTitle(title: string, fallbackNumber: number): string {
  const label = title.replace(/\s+/gu, " ").trim();
  const prefix =
    /^第\s*([\d０-９零〇一二两三四五六七八九十百千万亿]+)\s*[章节回]\s*[：:、.．—-]?\s*/u.exec(
      label
    );
  const number = prefix
    ? parseChapterNumber(prefix[1]!.normalize("NFKC"))
    : null;
  const name = prefix ? label.slice(prefix[0].length) : label;
  return `第${number ?? fallbackNumber}章 ${name || "未命名"}`;
}

function combinedLongDocument(
  format: "docx" | "epub",
  input: ExportLongManuscriptInput,
  assets: ManuscriptImageAssets
): Buffer {
  let chapterCount = 0;
  const sections = input.files.map(({ path, content, chapterNumber }) => {
    if (chapterNumber === undefined && path[0] !== "正文") {
      return { title: path.join(" / "), heading: "Heading2" as const, content };
    }
    chapterCount += 1;
    const title = path.at(-1)!;
    return {
      title:
        format === "docx"
          ? wordChapterTitle(title, chapterNumber ?? chapterCount)
          : title,
      heading: "Heading1" as const,
      content
    };
  });
  if (format === "epub")
    return buildEpubDocument(input.title, sections, assets);
  // A manuscript-only upload should start with the first chapter, not a cover.
  return buildDocxDocument(input.title, sections, assets, {
    showTitle: chapterCount !== sections.length,
    compress: true
  });
}

export async function exportLongManuscript(
  window: BrowserWindow,
  rawInput: ExportLongManuscriptInput,
  loadImages?: BookImageExportLoader
): Promise<ExportLongManuscriptResult> {
  const input = ExportLongManuscriptInputSchema.parse(rawInput);
  const format = input.format ?? "txt";
  const loadAssets =
    format === "md" ? loadMarkdownImages : loadManuscriptImages;
  if (input.mode && input.mode !== "folder") {
    const dialogs = {
      txt: [nativeText("saveLongExport"), "TXT"],
      md: [nativeText("exportMarkdown"), nativeText("markdownDocument")],
      docx: [nativeText("exportDocx"), nativeText("wordDocument")],
      epub: [nativeText("exportEpub"), nativeText("epubBook")]
    } as const;
    const [title, name] = dialogs[format];
    const selection = await dialog.showSaveDialog(window, {
      title,
      defaultPath: `${safeLongExportName(input.title, "长篇")}.${format}`,
      filters: [{ name, extensions: [format] }],
      properties: ["createDirectory", "showOverwriteConfirmation"]
    });
    if (selection.canceled || !selection.filePath) {
      return ExportLongManuscriptResultSchema.parse({ status: "cancelled" });
    }
    if (format !== "txt") {
      const filePath = ensureManuscriptExtension(
        selection.filePath,
        format,
        []
      );
      const { assets, missingImages } = await loadAssets(
        input.book,
        input.files.map((file) => file.content),
        loadImages
      );
      let fileSizeBytes: number | undefined;
      if (format === "md") {
        await writeMarkdownWithAssets(filePath, assets, (link) =>
          combinedLongManuscriptMarkdown(input, assets, link)
        );
      } else {
        const bytes = combinedLongDocument(format, input, assets);
        await writeFile(filePath, bytes);
        fileSizeBytes = bytes.length;
      }
      return ExportLongManuscriptResultSchema.parse({
        status: "saved",
        filePath,
        fileSizeBytes,
        fileCount: 1,
        missingImages
      });
    }
    // A single TXT only writes placeholders and never reads image bytes.
    await writeFile(
      selection.filePath,
      combinedLongManuscriptText(input),
      "utf8"
    );
    return ExportLongManuscriptResultSchema.parse({
      status: "saved",
      filePath: selection.filePath,
      fileCount: 1,
      missingImages: 0
    });
  }
  const selection = await dialog.showOpenDialog(window, {
    title: nativeText("chooseLongExport"),
    buttonLabel: nativeText("exportHere"),
    properties: ["openDirectory", "createDirectory"]
  });
  const parentDirectory = selection.filePaths[0];
  if (selection.canceled || !parentDirectory) {
    return ExportLongManuscriptResultSchema.parse({ status: "cancelled" });
  }
  const { assets, missingImages } = await loadAssets(
    input.book,
    input.files.map((file) => file.content),
    loadImages
  );
  return ExportLongManuscriptResultSchema.parse({
    status: "saved",
    missingImages,
    ...(await writeLongManuscriptExport(parentDirectory, input, assets))
  });
}
