import type { TextSelectionRange } from "./boundedTextHistory";

export function readAloudSource(content: string, range?: TextSelectionRange) {
  const selected = range ? content.slice(range.start, range.end) : "";
  const selection = Boolean(selected.trim());
  const source = selection ? selected : content;
  return {
    text: source.trim(),
    start:
      (selection && range ? range.start : 0) +
      source.length -
      source.trimStart().length,
    selection
  };
}

export function readingParagraph(
  content: string,
  offset: number
): TextSelectionRange | undefined {
  if (offset < 0 || offset >= content.length) return undefined;
  const start = content.lastIndexOf("\n", offset - 1) + 1;
  const end = content.indexOf("\n", offset);
  return { start, end: end < 0 ? content.length : end };
}

export type FollowMode = "following" | "scrolling" | "manual";

export function readingScrollTarget(
  viewport: { scrollTop: number; clientHeight: number; scrollHeight: number },
  top: number,
  bottom: number
): number | undefined {
  const { scrollTop, clientHeight: height, scrollHeight } = viewport;
  if (height <= 0 || scrollHeight <= height) return undefined;
  const visible =
    top >= scrollTop &&
    Math.min(bottom, top + height * 0.65) <= scrollTop + height * 0.88;
  if (visible) return undefined;
  return Math.max(0, Math.min(scrollHeight - height, top - height * 0.32));
}

export function nextFollowMode(
  mode: FollowMode,
  event: "user" | "scroll" | "scrollend" | "follow" | "resume"
): FollowMode {
  if (event === "resume") return "following";
  if (mode === "manual" || event === "user") return "manual";
  if (event === "scroll") return mode === "scrolling" ? "scrolling" : "manual";
  return event === "follow" ? "scrolling" : "following";
}
