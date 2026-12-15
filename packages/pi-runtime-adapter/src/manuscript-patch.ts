import type { PromptLocale } from "@deepwrite/contracts";

export interface ManuscriptPatchEdit {
  original_text: string;
  new_text: string;
  reason?: string;
}

export type ManuscriptPatchErrorCode =
  "empty_original" | "not_found" | "multiple_matches" | "overlapping_edits";

export type ManuscriptPatchResult =
  | {
      ok: true;
      content: string;
      appliedCount: number;
    }
  | {
      ok: false;
      code: ManuscriptPatchErrorCode;
      message: string;
    };

interface LocatedPatch {
  index: number;
  start: number;
  end: number;
  newText: string;
}

function normalizeNewlines(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

function restoreNewlines(text: string, useCrlf: boolean): string {
  return useCrlf ? text.replaceAll("\n", "\r\n") : text;
}

function countOccurrences(
  haystack: string,
  needle: string
): {
  first: number;
  count: number;
} {
  const first = haystack.indexOf(needle);
  if (first < 0) return { first: -1, count: 0 };
  let count = 1;
  let cursor = first + 1;
  while (cursor < haystack.length) {
    const next = haystack.indexOf(needle, cursor);
    if (next < 0) break;
    count += 1;
    cursor = next + 1;
  }
  return { first, count };
}

/**
 * Applies exact anchor-based local patches against `source` simultaneously:
 * - Normalizes CRLF/LF during matching while preserving the source file's
 *   original newline convention in the synthesized result.
 * - Requires every `original_text` to match uniquely in the original source.
 * - Rejects overlapping edit spans rather than silently chaining/corrupting.
 */
export function applyManuscriptPatches(
  source: string,
  edits: readonly ManuscriptPatchEdit[],
  locale?: PromptLocale
): ManuscriptPatchResult {
  const english = locale === "en-US";
  const useCrlf = source.includes("\r\n");
  const normalizedSource = normalizeNewlines(source);
  const located: LocatedPatch[] = [];

  for (let index = 0; index < edits.length; index += 1) {
    const edit = edits[index]!;
    if (!edit.original_text) {
      return {
        ok: false,
        code: "empty_original",
        message: english
          ? "original_text cannot be empty."
          : "original_text 不能为空。"
      };
    }
    const normalizedNeedle = normalizeNewlines(edit.original_text);
    const { first, count } = countOccurrences(
      normalizedSource,
      normalizedNeedle
    );
    if (count === 0) {
      const snippet = edit.original_text.slice(0, 80);
      return {
        ok: false,
        code: "not_found",
        message: english
          ? `Original passage not found: ${snippet}`
          : `未替换：没有找到原文片段：${snippet}`
      };
    }
    if (count > 1) {
      const snippet = edit.original_text.slice(0, 80);
      return {
        ok: false,
        code: "multiple_matches",
        message: english
          ? `The passage occurs ${count} times. Supply longer, unique context: ${snippet}`
          : `未替换：原文片段出现多次（命中 ${count} 处），请提供更长且唯一的上下文：${snippet}`
      };
    }
    located.push({
      index,
      start: first,
      end: first + normalizedNeedle.length,
      newText: normalizeNewlines(edit.new_text)
    });
  }

  // Detect overlapping spans on the original source before synthesizing.
  const byStart = [...located].sort(
    (left, right) => left.start - right.start || left.end - right.end
  );
  for (let i = 1; i < byStart.length; i += 1) {
    const prev = byStart[i - 1]!;
    const curr = byStart[i]!;
    if (curr.start < prev.end) {
      return {
        ok: false,
        code: "overlapping_edits",
        message: english
          ? `Edits #${prev.index + 1} and #${curr.index + 1} overlap in the source text. Merge them into one non-overlapping replacement.`
          : `未替换：第 ${prev.index + 1} 处与第 ${curr.index + 1} 处编辑区间重叠，请合并为单条不重叠替换。`
      };
    }
  }

  // Apply from highest offset downward so earlier indices remain exact.
  let next = normalizedSource;
  for (let i = byStart.length - 1; i >= 0; i -= 1) {
    const patch = byStart[i]!;
    next = `${next.slice(0, patch.start)}${patch.newText}${next.slice(patch.end)}`;
  }

  return {
    ok: true,
    content: restoreNewlines(next, useCrlf),
    appliedCount: located.length
  };
}

/**
 * Appends an explicit full-chapter fallback hint after consecutive patch
 * match failures so weaker models do not loop endlessly on punctuation drift.
 */
export function formatPatchFailureWithFallback(
  message: string,
  consecutiveFailures: number,
  locale?: PromptLocale
): string {
  if (consecutiveFailures < 2) return message;
  return locale === "en-US"
    ? `${message}\nLocal patch failed ${consecutiveFailures} times in a row. Consider falling back to full-document write (content + overwrite_mode=replace_all) after a full read.`
    : `${message}\n局部替换已连续失败 ${consecutiveFailures} 次；如原文锚点难以精确匹配，建议回退为完整读取后使用整篇写入（content + overwrite_mode=replace_all）。`;
}
