import {
  decodeAnalysisText as decodeLongBookAnalysisText,
  normalizeText
} from "./text-decoder";
import { readEpubBook } from "./epub-reader";
export { decodeAnalysisText as decodeLongBookAnalysisText } from "./text-decoder";
import { lstat, readFile, readdir } from "node:fs/promises";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import {
  LONG_BOOK_ANALYSIS_MAX_CHAPTER_CHARACTERS,
  LONG_BOOK_ANALYSIS_MAX_DIRECTORY_BYTES,
  LONG_BOOK_ANALYSIS_MAX_FILE_BYTES,
  LONG_BOOK_ANALYSIS_MAX_SOURCE_CHAPTERS,
  LONG_BOOK_ANALYSIS_MAX_TOTAL_CHARACTERS,
  LongBookAnalysisSourceSchema,
  type LongBookAnalysisChapter,
  type LongBookAnalysisDiagnostic,
  type LongBookAnalysisSource,
  type LongBookAnalysisSourceKind
} from "@deepwrite/contracts";
import { createId } from "@deepwrite/shared";

const SUPPORTED_EXTENSIONS = new Set([".txt", ".md", ".markdown"]);
const CHINESE_NUMBER = "0-9零一二两三四五六七八九十百千万〇○";
const CHAPTER_HEADING = new RegExp(
  `^\\s*(第[${CHINESE_NUMBER}]+(?:章|回|节|篇))(?:[\\s:：._—-]*(.{1,80}))?\\s*$`,
  "u"
);
const VOLUME_PREFIX_SOURCE = `(?:第[${CHINESE_NUMBER}]+(?:卷|部)|卷[${CHINESE_NUMBER}]+|(?:上|中|下)卷|(?:volume|vol\\.?)\\s*(?:[0-9]+|[ivxlcdm]+))`;
const VOLUME_HEADING_WITH_DELIMITER = new RegExp(
  `^(${VOLUME_PREFIX_SOURCE})(?:(?:[\\s:：._—\\-·、]+(.{1,60}))|([《【（(\\[「『][^\\r\\n]{1,60}[》】）)\\]」』]))?$`,
  "iu"
);
const BRACKETED_VOLUME_HEADING = new RegExp(
  `^(?:【(${VOLUME_PREFIX_SOURCE})】|\\[(${VOLUME_PREFIX_SOURCE})\\])(?:[\\s:：._—\\-·、]*(.{1,60}))?$`,
  "iu"
);
const VOLUME_BODY_PROSE_PUNCTUATION = /[。！？；，]/u;
const VOLUME_ASCII_SENTENCE_END = /[!?;]$/u;
const VOLUME_MULTIWORD_PERIOD_END = /\s.*\.\s*$/u;
const SPECIAL_HEADING =
  /^\s*((?:序章|楔子|引子|前言|后记|尾声|终章|大结局|番外(?:篇|章)?)(?:[\s:：._—-]+.{1,80})?)\s*$/u;
const BARE_SPECIAL_HEADING =
  /^(?:序章|楔子|引子|前言|后记|尾声|终章|大结局|番外(?:篇|章)?)$/u;
const ENGLISH_HEADING =
  /^\s*(chapter\s+[0-9ivxlcdm]+)(?:[\s:：._—-]+(.{1,80}))?\s*$/iu;
const NUMERIC_HEADING = /^\s*(\d{1,6})(?:[.、\s:：_—-]+(.{1,80}))?\s*$/u;
const INLINE_STRONG_CHAPTER_TAIL = new RegExp(
  `(?:[\\s/｜|·—\\-:：]+|(?<=[】\\]》）)」』]))(第[${CHINESE_NUMBER}]+(?:章|回|节|篇)(?:[\\s:：._—-]*.{1,80})?|(?:序章|楔子|引子|前言|后记|尾声|终章|大结局|番外(?:篇|章)?)(?:[\\s:：._—-]+.{1,80})?|chapter\\s+[0-9ivxlcdm]+(?:[\\s:：._—-]+.{1,80})?)\\s*$`,
  "iu"
);
const PUBLICATION_TIMESTAMP =
  /^\d{4}-\d{1,2}-\d{1,2}\s*\d{1,2}:\d{2}(?::\d{2})?\s*(?:发表|发布)?$/u;
const DECORATIVE_PREFIX_LINE = /^(?:正文|目录|contents?|[-=_*—·]{3,})$/iu;

interface HeadingCandidate {
  lineIndex: number;
  blockStart: number;
  contentStart: number;
  title: string;
  rawHeading: string;
  declaredVolume?: string;
  volumeFallback?: string;
  confidence: "strong" | "numeric";
}

interface TextLine {
  text: string;
  start: number;
  end: number;
}

function isDecorativePrefix(text: string): boolean {
  const lines = normalizeText(text)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return (
    lines.length > 0 && lines.every((line) => DECORATIVE_PREFIX_LINE.test(line))
  );
}

function textLines(text: string): TextLine[] {
  const lines: TextLine[] = [];
  let start = 0;
  for (let index = 0; index <= text.length; index += 1) {
    if (index !== text.length && text[index] !== "\n") continue;
    lines.push({ text: text.slice(start, index), start, end: index });
    start = index + 1;
  }
  return lines;
}

function joinedHeading(primary: string, secondary?: string): string {
  return [primary.trim(), secondary?.trim()].filter(Boolean).join(" ");
}

function isValidVolumeSubtitle(subtitle: string | undefined): boolean {
  if (!subtitle) return true;
  const trimmed = subtitle.trim();
  if (!trimmed || trimmed.length > 60) return false;
  if (VOLUME_BODY_PROSE_PUNCTUATION.test(trimmed)) return false;
  if (VOLUME_ASCII_SENTENCE_END.test(trimmed)) return false;
  if (VOLUME_MULTIWORD_PERIOD_END.test(trimmed)) return false;
  return true;
}

function parseVolumeHeading(text: string): string | undefined {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 100) return undefined;
  const unwrapped =
    (trimmed.startsWith("【") && trimmed.endsWith("】")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
      ? trimmed.slice(1, -1).trim()
      : trimmed;
  const directMatch = VOLUME_HEADING_WITH_DELIMITER.exec(unwrapped);
  if (directMatch) {
    const subtitle = directMatch[2] ?? directMatch[3];
    if (!isValidVolumeSubtitle(subtitle)) return undefined;
    return joinedHeading(directMatch[1]!, subtitle);
  }
  const bracketedPrefixMatch = BRACKETED_VOLUME_HEADING.exec(trimmed);
  if (bracketedPrefixMatch) {
    const prefix = bracketedPrefixMatch[1] ?? bracketedPrefixMatch[2];
    const subtitle = bracketedPrefixMatch[3];
    if (!prefix || !isValidVolumeSubtitle(subtitle)) return undefined;
    return joinedHeading(prefix, subtitle);
  }
  return undefined;
}

function parseStrongChapterHeading(text: string): string | undefined {
  const cleaned = text.trim();
  if (!cleaned || cleaned.length > 100) return undefined;
  const chapterMatch = CHAPTER_HEADING.exec(cleaned);
  if (chapterMatch) return joinedHeading(chapterMatch[1]!, chapterMatch[2]);
  const specialMatch = SPECIAL_HEADING.exec(cleaned);
  if (specialMatch) return specialMatch[1]!.trim();
  const englishMatch = ENGLISH_HEADING.exec(cleaned);
  if (englishMatch) return joinedHeading(englishMatch[1]!, englishMatch[2]);
  return undefined;
}

function parseInlineVolumeAndChapter(
  cleaned: string
): { volume: string; title: string } | undefined {
  if (!cleaned || cleaned.length > 120) return undefined;
  const tailMatch = INLINE_STRONG_CHAPTER_TAIL.exec(cleaned);
  if (!tailMatch || tailMatch.index <= 0) return undefined;
  const volumePart = cleaned.slice(0, tailMatch.index).trim();
  const chapterPart = tailMatch[1]?.trim();
  if (!volumePart || !chapterPart) return undefined;
  const volume = parseVolumeHeading(volumePart);
  if (!volume) return undefined;
  const title = parseStrongChapterHeading(chapterPart);
  if (!title) return undefined;
  return { volume, title };
}

function collectHeadings(lines: readonly TextLine[]): HeadingCandidate[] {
  const candidates: HeadingCandidate[] = [];
  let pendingVolume: string | undefined;
  let pendingVolumeStart: number | undefined;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex]!;
    const cleaned = line.text.trim();
    if (!cleaned || cleaned.length > 120) continue;
    const inlineHeading = parseInlineVolumeAndChapter(cleaned);
    if (inlineHeading) {
      const rawHeading = line.text.trimEnd();
      const volumeFallback = BARE_SPECIAL_HEADING.test(inlineHeading.title)
        ? parseVolumeHeading(cleaned)
        : undefined;
      candidates.push({
        lineIndex,
        blockStart: pendingVolumeStart ?? line.start,
        contentStart: line.end + (line.end < lines.at(-1)!.end ? 1 : 0),
        title: inlineHeading.title,
        rawHeading: rawHeading.length <= 1_024 ? rawHeading : cleaned,
        declaredVolume: inlineHeading.volume,
        ...(volumeFallback ? { volumeFallback } : {}),
        confidence: "strong"
      });
      pendingVolume = undefined;
      pendingVolumeStart = undefined;
      continue;
    }
    if (cleaned.length > 100) continue;
    const volumeHeading = parseVolumeHeading(cleaned);
    if (volumeHeading) {
      pendingVolume = volumeHeading;
      pendingVolumeStart ??= line.start;
      continue;
    }
    const strongTitle = parseStrongChapterHeading(cleaned);
    const numericMatch =
      strongTitle || PUBLICATION_TIMESTAMP.test(cleaned)
        ? null
        : NUMERIC_HEADING.exec(cleaned);
    const title =
      strongTitle ??
      (numericMatch
        ? joinedHeading(numericMatch[1]!, numericMatch[2])
        : undefined);
    if (!title) continue;
    const rawHeading = line.text.trimEnd();
    candidates.push({
      lineIndex,
      blockStart: pendingVolumeStart ?? line.start,
      contentStart: line.end + (line.end < lines.at(-1)!.end ? 1 : 0),
      title,
      rawHeading: rawHeading.length <= 1_024 ? rawHeading : cleaned,
      ...(pendingVolume ? { declaredVolume: pendingVolume } : {}),
      confidence: numericMatch ? "numeric" : "strong"
    });
    pendingVolume = undefined;
    pendingVolumeStart = undefined;
  }
  const numericCount = candidates.filter(
    (candidate) => candidate.confidence === "numeric"
  ).length;
  const strongCount = candidates.length - numericCount;
  return candidates.filter(
    (candidate) =>
      candidate.confidence === "strong" || numericCount >= 2 || strongCount >= 1
  );
}

function chapter(
  order: number,
  title: string,
  sourceName: string,
  text: string,
  volume?: string,
  rawHeading?: string
): LongBookAnalysisChapter | undefined {
  const normalized = normalizeText(text);
  if (!normalized) return undefined;
  if (normalized.length > LONG_BOOK_ANALYSIS_MAX_CHAPTER_CHARACTERS) {
    throw new Error(`章节“${title}”超过 10,000,000 字符，无法安全导入。`);
  }
  const heading = rawHeading?.trimEnd();
  return {
    id: createId("long_book_analysis_chapter"),
    order,
    title,
    ...(heading?.trim() ? { rawHeading: heading } : {}),
    ...(volume ? { volume } : {}),
    sourceName,
    text: normalized,
    charCount: normalized.replace(/\p{White_Space}/gu, "").length
  };
}

export function parseLongBookAnalysisTxt(
  text: string,
  sourceName: string
): {
  chapters: LongBookAnalysisChapter[];
  diagnostics: LongBookAnalysisDiagnostic[];
} {
  const normalized = normalizeText(text);
  if (!normalized) throw new Error(`“${sourceName}”没有可读取的正文。`);
  const lines = textLines(normalized);
  const headings = collectHeadings(lines);
  const diagnostics: LongBookAnalysisDiagnostic[] = [];
  if (!headings.length) {
    diagnostics.push({
      code: "chapter_heading_not_found",
      message: "未识别到可靠章节标题，已将全文作为一章；可在页面中手动拆分。",
      sourceName
    });
    return {
      chapters: [
        chapter(
          1,
          basename(sourceName, extname(sourceName)) || "全文",
          sourceName,
          normalized
        )!
      ],
      diagnostics
    };
  }

  const chapters: LongBookAnalysisChapter[] = [];
  const firstHeading = headings[0]!;
  const prefix = normalized.slice(0, firstHeading.blockStart);
  const preface = isDecorativePrefix(prefix)
    ? undefined
    : chapter(1, "正文前内容", sourceName, prefix);
  if (preface) {
    chapters.push(preface);
    diagnostics.push({
      code: "preface_detected",
      message: "首个章节标题前存在正文，已单独保留为“正文前内容”。",
      sourceName
    });
  }
  let emptyHeadingCount = 0;
  let leadingEmptyHeadingCount = 0;
  let hasRealHeadingChapter = false;
  let activeVolume: string | undefined;
  let pendingVolume: string | undefined;
  headings.forEach((heading, index) => {
    const next = headings[index + 1];
    const end = next ? next.blockStart : normalized.length;
    const rawBody = normalized.slice(heading.contentStart, end);
    const hasDecorativeSeparator = isDecorativePrefix(rawBody);
    const effectiveBody = hasDecorativeSeparator ? "" : rawBody;
    const hasBody = normalizeText(effectiveBody).length > 0;
    if (!hasBody) {
      if (heading.volumeFallback && !hasDecorativeSeparator) {
        pendingVolume = heading.volumeFallback;
        return;
      }
      emptyHeadingCount += 1;
      if (!hasRealHeadingChapter) {
        if (hasDecorativeSeparator) {
          leadingEmptyHeadingCount = 0;
          pendingVolume = undefined;
        } else {
          leadingEmptyHeadingCount += 1;
          pendingVolume =
            leadingEmptyHeadingCount === 1
              ? (heading.declaredVolume ?? pendingVolume)
              : undefined;
        }
      } else if (heading.declaredVolume) {
        pendingVolume = heading.declaredVolume;
      }
      return;
    }
    const resolvedVolume =
      heading.declaredVolume ?? pendingVolume ?? activeVolume;
    pendingVolume = undefined;
    activeVolume = resolvedVolume;
    hasRealHeadingChapter = true;
    const parsed = chapter(
      chapters.length + 1,
      heading.title,
      sourceName,
      effectiveBody,
      resolvedVolume,
      heading.rawHeading
    );
    if (parsed) chapters.push(parsed);
  });
  if (emptyHeadingCount > 0) {
    diagnostics.push({
      code: "empty_headings_skipped",
      message: `已跳过 ${emptyHeadingCount.toLocaleString("zh-CN")} 个没有正文的章节标题，其余正文已继续导入。`,
      sourceName
    });
  }
  if (!chapters.length)
    throw new Error(`“${sourceName}”没有可读取的章节正文。`);
  return { chapters, diagnostics };
}

async function readRegularFile(
  path: string,
  maximumBytes = LONG_BOOK_ANALYSIS_MAX_FILE_BYTES
): Promise<Buffer> {
  const stats = await lstat(path);
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new Error("长篇拆书来源必须是普通文件，不能使用符号链接。");
  }
  if (stats.size > maximumBytes) {
    throw new Error(
      `“${basename(path)}”超过 ${maximumBytes / (1024 * 1024)} MiB，无法安全导入。`
    );
  }
  return readFile(path);
}

async function collectDirectoryFiles(
  root: string,
  current: string,
  files: string[],
  diagnostics: LongBookAnalysisDiagnostic[]
): Promise<void> {
  const entries = await readdir(current, { withFileTypes: true });
  entries.sort((left, right) =>
    left.name.localeCompare(right.name, "zh-CN", {
      numeric: true,
      sensitivity: "base"
    })
  );
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const path = join(current, entry.name);
    if (entry.isSymbolicLink()) {
      diagnostics.push({
        code: "symbolic_link_skipped",
        message: "已跳过符号链接。",
        sourceName: relative(root, path)
      });
      continue;
    }
    if (entry.isDirectory()) {
      await collectDirectoryFiles(root, path, files, diagnostics);
      continue;
    }
    if (!entry.isFile()) continue;
    if (!SUPPORTED_EXTENSIONS.has(extname(entry.name).toLocaleLowerCase())) {
      continue;
    }
    files.push(path);
    if (files.length > LONG_BOOK_ANALYSIS_MAX_SOURCE_CHAPTERS) {
      throw new Error(
        `章节文件数量超过 ${LONG_BOOK_ANALYSIS_MAX_SOURCE_CHAPTERS.toLocaleString("zh-CN")} 个安全上限。`
      );
    }
  }
}

function parseLongBookAnalysisEpub(
  bytes: Buffer,
  sourceName: string
): ReturnType<typeof parseLongBookAnalysisTxt> {
  const book = readEpubBook(bytes);
  const fromSections = (
    sections: readonly {
      title: string;
      volume?: string;
      rawHeading?: string;
      text: string;
      path: string;
    }[]
  ) => ({
    chapters: sections.map((section, index) =>
      chapter(
        index + 1,
        section.title,
        section.path,
        section.text,
        section.volume,
        section.rawHeading
      )!
    ),
    diagnostics: []
  });
  if (book.chapters) return fromSections(book.chapters);
  // Without a usable table of contents, headings in the text decide the split.
  const parsed = parseLongBookAnalysisTxt(
    book.documents.map((document) => document.text).join("\n"),
    sourceName
  );
  const unsplit = parsed.diagnostics.some(
    (diagnostic) => diagnostic.code === "chapter_heading_not_found"
  );
  if (!unsplit || book.documents.length < 2) return parsed;
  return fromSections(
    book.documents.map((document, index) => ({
      title: document.heading ?? `第 ${index + 1} 节`,
      text: document.text,
      path: document.path
    }))
  );
}

/** A single book file; the stored source kind stays "txt" for both formats. */
async function readFileSource(path: string): Promise<LongBookAnalysisSource> {
  const epub = extname(path).toLowerCase() === ".epub";
  const bytes = await readRegularFile(
    path,
    // Illustrated books are large while their text stays small.
    epub
      ? LONG_BOOK_ANALYSIS_MAX_DIRECTORY_BYTES
      : LONG_BOOK_ANALYSIS_MAX_FILE_BYTES
  );
  const parsed = epub
    ? parseLongBookAnalysisEpub(bytes, basename(path))
    : parseLongBookAnalysisTxt(
        decodeLongBookAnalysisText(bytes),
        basename(path)
      );
  return LongBookAnalysisSourceSchema.parse({
    id: createId("long_book_analysis_source"),
    kind: "txt",
    name: basename(path),
    chapters: parsed.chapters,
    diagnostics: parsed.diagnostics
  });
}

async function readDirectorySource(
  path: string
): Promise<LongBookAnalysisSource> {
  const rootStats = await lstat(path);
  if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
    throw new Error("长篇拆书来源必须是普通文件夹，不能使用符号链接。");
  }
  const diagnostics: LongBookAnalysisDiagnostic[] = [];
  const files: string[] = [];
  await collectDirectoryFiles(path, path, files, diagnostics);
  if (!files.length)
    throw new Error("所选文件夹中没有 TXT 或 Markdown 章节文件。");
  let totalBytes = 0;
  let totalCharacters = 0;
  const chapters: LongBookAnalysisChapter[] = [];
  for (const filePath of files) {
    const stats = await lstat(filePath);
    if (stats.size > LONG_BOOK_ANALYSIS_MAX_FILE_BYTES) {
      throw new Error(
        `“${relative(path, filePath)}”超过 25 MiB，无法安全导入。`
      );
    }
    totalBytes += stats.size;
    if (totalBytes > LONG_BOOK_ANALYSIS_MAX_DIRECTORY_BYTES) {
      throw new Error("章节文件夹总大小超过 100 MiB，无法安全导入。");
    }
    const text = decodeLongBookAnalysisText(await readFile(filePath));
    if (!text) {
      diagnostics.push({
        code: "empty_file_skipped",
        message: "空章节文件已跳过。",
        sourceName: relative(path, filePath)
      });
      continue;
    }
    totalCharacters += text.length;
    if (totalCharacters > LONG_BOOK_ANALYSIS_MAX_TOTAL_CHARACTERS) {
      throw new Error("章节文件夹正文超过 50,000,000 字符安全上限。");
    }
    const relativePath = relative(path, filePath);
    const parent = dirname(relativePath);
    const title = basename(filePath, extname(filePath));
    const parsed = chapter(
      chapters.length + 1,
      title,
      relativePath,
      text,
      parent === "." ? undefined : parent.split(sep).join(" / ")
    );
    if (parsed) chapters.push(parsed);
  }
  if (!chapters.length) throw new Error("所选文件夹中没有可读取的章节正文。");
  return LongBookAnalysisSourceSchema.parse({
    id: createId("long_book_analysis_source"),
    kind: "directory",
    name: basename(path),
    chapters,
    diagnostics
  });
}

export async function readLongBookAnalysisSource(
  kind: LongBookAnalysisSourceKind,
  path: string
): Promise<LongBookAnalysisSource> {
  return kind === "txt" ? readFileSource(path) : readDirectorySource(path);
}
