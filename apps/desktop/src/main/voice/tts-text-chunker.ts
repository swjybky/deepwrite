// Deterministic Markdown cleanup and sentence-aware segmentation for streaming TTS.
// Segments stay far below provider limits so the first audio arrives quickly and
// local Kokoro synthesis remains responsive.

const FIRST_SEGMENT_TARGET = 55;
const SEGMENT_TARGET = 180;
const SEGMENT_HARD_LIMIT = 260;
const SENTENCE_ENDINGS = "。！？!?；;…";
const TRAILING_QUOTES = "”’」』）)]}】\"'";
const CLAUSE_ENDINGS = "，,、：:";

const FENCED_CODE = /```[\s\S]*?(?:```|$)/gu;
const HTML_COMMENT = /<!--[\s\S]*?-->/gu;
const MARKDOWN_IMAGE = /!\[[^\]]*\]\([^()]*(?:\([^()]*\)[^()]*)*\)/gu;
const MARKDOWN_LINK = /\[([^\]]*)\]\([^()]*(?:\([^()]*\)[^()]*)*\)/gu;
const INLINE_CODE = /`([^`\n]+)`/gu;
const HTML_TAG =
  /<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^>]*|\/?)>|<[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^>\s]+>/gu;
const HEADING = /^[ \t]{0,3}#{1,6}[ \t]+/gmu;
const BLOCKQUOTE = /^[ \t]{0,3}>[ \t]?/gmu;
const HORIZONTAL_RULE = /^[ \t]{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/gmu;

interface MappedText {
  text: string;
  /** Original UTF-16 offset in the raw input for each UTF-16 code unit in `text`. */
  offsets: Int32Array;
}

type MappedReplacement =
  | { kind: "literal"; value: string }
  | { kind: "slice"; start: number; end: number };

function createMappedText(rawText: string): MappedText {
  const offsets = new Int32Array(rawText.length);
  for (let index = 0; index < rawText.length; index += 1) {
    offsets[index] = index;
  }
  return { text: rawText, offsets };
}

function replaceMapped(
  input: MappedText,
  pattern: RegExp,
  replacer: (match: RegExpExecArray) => MappedReplacement
): MappedText {
  const regex = new RegExp(pattern.source, pattern.flags);
  const parts: string[] = [];
  const offsetChunks: Array<
    | { offsets: Int32Array; start: number; end: number }
    | { fill: number; length: number }
  > = [];
  let cursor = 0;
  let totalLength = 0;
  let matched = false;

  for (
    let match = regex.exec(input.text);
    match;
    match = regex.exec(input.text)
  ) {
    matched = true;
    const matchStart = match.index;
    const matchEnd = matchStart + match[0].length;
    if (matchStart > cursor) {
      parts.push(input.text.slice(cursor, matchStart));
      offsetChunks.push({
        offsets: input.offsets,
        start: cursor,
        end: matchStart
      });
      totalLength += matchStart - cursor;
    }
    const replacement = replacer(match);
    if (replacement.kind === "slice") {
      if (replacement.end > replacement.start) {
        parts.push(input.text.slice(replacement.start, replacement.end));
        offsetChunks.push({
          offsets: input.offsets,
          start: replacement.start,
          end: replacement.end
        });
        totalLength += replacement.end - replacement.start;
      }
    } else if (replacement.value.length > 0) {
      const anchor =
        matchStart < input.offsets.length
          ? input.offsets[matchStart]!
          : (input.offsets[input.offsets.length - 1] ?? 0);
      parts.push(replacement.value);
      offsetChunks.push({ fill: anchor, length: replacement.value.length });
      totalLength += replacement.value.length;
    }
    cursor = matchEnd;
    if (match[0].length === 0) regex.lastIndex += 1;
  }

  if (!matched) return input;

  if (cursor < input.text.length) {
    parts.push(input.text.slice(cursor));
    offsetChunks.push({
      offsets: input.offsets,
      start: cursor,
      end: input.text.length
    });
    totalLength += input.text.length - cursor;
  }

  const nextOffsets = new Int32Array(totalLength);
  let write = 0;
  for (const chunk of offsetChunks) {
    if ("offsets" in chunk) {
      nextOffsets.set(chunk.offsets.subarray(chunk.start, chunk.end), write);
      write += chunk.end - chunk.start;
    } else {
      nextOffsets.fill(chunk.fill, write, write + chunk.length);
      write += chunk.length;
    }
  }
  return { text: parts.join(""), offsets: nextOffsets };
}

/** Strip cross-line Markdown structures on the full document while preserving
 * exact UTF-16 source offsets for every surviving character. */
function stripDocumentMarkdown(rawText: string): MappedText {
  let mapped = createMappedText(rawText);
  mapped = replaceMapped(mapped, /\r\n?/gu, () => ({
    kind: "literal",
    value: "\n"
  }));
  mapped = replaceMapped(mapped, FENCED_CODE, () => ({
    kind: "literal",
    value: "\n"
  }));
  mapped = replaceMapped(mapped, HTML_COMMENT, (match) => ({
    kind: "literal",
    value: match[0].includes("\n") ? "\n" : ""
  }));
  mapped = replaceMapped(mapped, MARKDOWN_IMAGE, (match) => ({
    kind: "literal",
    value: match[0].includes("\n") ? "\n" : " "
  }));
  mapped = replaceMapped(mapped, MARKDOWN_LINK, (match) => {
    const label = match[1] ?? "";
    const labelStart = match.index + 1;
    return {
      kind: "slice",
      start: labelStart,
      end: labelStart + label.length
    };
  });
  mapped = replaceMapped(mapped, HTML_TAG, (match) => ({
    kind: "literal",
    value: match[0].includes("\n") ? "\n" : " "
  }));
  return mapped;
}

function cleanInlineAndBlockSyntax(text: string): string {
  return text
    .replace(INLINE_CODE, "$1")
    .replace(BLOCKQUOTE, "")
    .replace(HEADING, "")
    .replace(HORIZONTAL_RULE, "\n")
    .replace(/\*\*|__|~~/gu, "")
    .replace(/[*_`]/gu, "")
    .replace(/\t/gu, " ")
    .replace(/[ \u00a0]{2,}/gu, " ")
    .replace(/ *\n */gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

function sourceLineStart(rawText: string, offset: number): number {
  let index = Math.min(Math.max(0, offset), rawText.length);
  while (index > 0) {
    const previous = rawText[index - 1];
    if (previous === "\n" || previous === "\r") break;
    index -= 1;
  }
  return index;
}

/** Strip Markdown so the spoken result sounds like prose, not source code. */
export function prepareTextForTts(rawText: string): string {
  return cleanInlineAndBlockSyntax(stripDocumentMarkdown(rawText).text);
}

interface Boundary {
  end: number;
  rank: number;
}

function collectBoundaries(window: string): Boundary[] {
  const boundaries: Boundary[] = [];
  for (let index = 0; index < window.length; index += 1) {
    const character = window[index]!;
    if (SENTENCE_ENDINGS.includes(character)) {
      let end = index + 1;
      while (
        end < window.length &&
        (SENTENCE_ENDINGS.includes(window[end]!) ||
          TRAILING_QUOTES.includes(window[end]!))
      )
        end += 1;
      boundaries.push({ end, rank: 2 });
      index = end - 1;
      continue;
    }
    if (CLAUSE_ENDINGS.includes(character)) {
      boundaries.push({ end: index + 1, rank: 1 });
      continue;
    }
    if (/\s/u.test(character)) boundaries.push({ end: index + 1, rank: 0 });
  }
  return boundaries;
}

function chooseBoundary(window: string, target: number): Boundary | undefined {
  const boundaries = collectBoundaries(window);
  if (boundaries.length === 0) return undefined;
  const bestRank = Math.max(...boundaries.map((boundary) => boundary.rank));
  const preferred = boundaries.filter((boundary) => boundary.rank === bestRank);
  const beforeTarget = preferred.filter(
    (boundary) => boundary.end <= target && boundary.end > 0
  );
  if (beforeTarget.length > 0) return beforeTarget.at(-1);
  return preferred.find((boundary) => boundary.end > target);
}

function speakable(segment: string): boolean {
  return /[\p{L}\p{N}]/u.test(segment);
}

export interface TtsSegment {
  text: string;
  paragraphStart: number;
}

/** Providers do not supply paragraph timestamps. Keep each request within one
 * source paragraph and retain its UTF-16 offset through Markdown cleanup. */
export function splitTtsSegments(text: string): TtsSegment[] {
  const segments: TtsSegment[] = [];
  const mapped = stripDocumentMarkdown(text);
  for (const line of mapped.text.matchAll(/[^\n]+/gu)) {
    const firstContentOffset = line[0].search(/\S/u);
    if (firstContentOffset < 0) continue;
    let remaining = cleanInlineAndBlockSyntax(line[0]);
    if (remaining.length === 0) continue;
    const rawOffset = mapped.offsets[line.index + firstContentOffset] ?? 0;
    const paragraphStart = sourceLineStart(text, rawOffset);
    const endsAtBreak = line.index + line[0].length < mapped.text.length;
    while (remaining.length > 0) {
      const target =
        segments.length === 0 ? FIRST_SEGMENT_TARGET : SEGMENT_TARGET;
      const window = remaining.slice(0, SEGMENT_HARD_LIMIT);
      const end =
        endsAtBreak && remaining.length <= SEGMENT_HARD_LIMIT
          ? remaining.length
          : (chooseBoundary(window, target)?.end ?? window.length);
      const raw = remaining.slice(0, end).trim();
      remaining = remaining.slice(end).trimStart();
      if (speakable(raw)) segments.push({ text: raw, paragraphStart });
    }
  }
  return segments;
}
