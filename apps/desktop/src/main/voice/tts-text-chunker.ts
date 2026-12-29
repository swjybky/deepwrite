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
const MARKDOWN_IMAGE = /!\[[^\]]*\]\([^)]*\)/gu;
const MARKDOWN_LINK = /\[([^\]]*)\]\([^)]*\)/gu;
const INLINE_CODE = /`([^`\n]+)`/gu;
const HTML_TAG = /<[^>]*>/gu;
const HEADING = /^[ \t]{0,3}#{1,6}[ \t]+/gmu;
const BLOCKQUOTE = /^[ \t]{0,3}>[ \t]?/gmu;
const HORIZONTAL_RULE = /^[ \t]{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/gmu;

/** Strip Markdown so the spoken result sounds like prose, not source code. */
export function prepareTextForTts(rawText: string): string {
  return rawText
    .replace(/\r\n?/gu, "\n")
    .replace(FENCED_CODE, "\n")
    .replace(MARKDOWN_IMAGE, " ")
    .replace(MARKDOWN_LINK, "$1")
    .replace(INLINE_CODE, "$1")
    .replace(HTML_TAG, " ")
    .replace(HEADING, "")
    .replace(BLOCKQUOTE, "")
    .replace(HORIZONTAL_RULE, "\n")
    .replace(/\*\*|__|~~/gu, "")
    .replace(/[*_`]/gu, "")
    .replace(/\t/gu, " ")
    .replace(/[ \u00a0]{2,}/gu, " ")
    .replace(/ *\n */gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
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
  const prose = text.replace(FENCED_CODE, (block) =>
    block.replace(/[^\r\n]+/gu, (line) => " ".repeat(line.length))
  );
  for (const line of prose.matchAll(/[^\r\n]+/gu)) {
    let remaining = prepareTextForTts(line[0]);
    const endsAtBreak = line.index + line[0].length < prose.length;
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
      if (speakable(raw))
        segments.push({ text: raw, paragraphStart: line.index });
    }
  }
  return segments;
}
