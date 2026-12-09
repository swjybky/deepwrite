import { createScopedTranslator } from "../../i18n";
import {
  LONG_BOOK_ANALYSIS_MAX_CHAPTER_CHARACTERS,
  LongBookAnalysisChapterSchema,
  type LongBookAnalysisChapter
} from "@deepwrite/contracts/renderer";
import { createId } from "@deepwrite/shared";

const t = createScopedTranslator("extras.longBookAnalysis");
const MAX_VOLUME_TITLE_LENGTH = 256;

export interface AnalysisVolumeGroup {
  key: string;
  volume?: string;
  startOrder: number;
  endOrder: number;
  chapterIds: string[];
  chapterCount: number;
  firstChapterId: string;
}

function normalize(
  chapters: readonly LongBookAnalysisChapter[]
): LongBookAnalysisChapter[] {
  return chapters.map((chapter, index) => {
    const trimmedVolume = chapter.volume?.trim();
    const { volume: _previousVolume, ...rest } = chapter;
    return LongBookAnalysisChapterSchema.parse({
      ...rest,
      ...(trimmedVolume ? { volume: trimmedVolume } : {}),
      order: index + 1,
      charCount: chapter.text.replace(/\s/gu, "").length || chapter.text.length
    });
  });
}

function withChapterVolume(
  chapter: LongBookAnalysisChapter,
  volume: string | undefined
): LongBookAnalysisChapter {
  if (volume) return { ...chapter, volume };
  const { volume: _removed, ...rest } = chapter;
  return rest;
}

function normalizeVolumeRange(
  chapters: readonly LongBookAnalysisChapter[],
  startOrder: number,
  endOrder: number
): { start: number; end: number } {
  const start = Math.trunc(startOrder);
  const end = Math.trunc(endOrder);
  if (
    !Number.isFinite(startOrder) ||
    !Number.isFinite(endOrder) ||
    start < 1 ||
    end < start ||
    end > chapters.length
  ) {
    throw new Error(t("invalidVolumeRange"));
  }
  return { start, end };
}

export function groupAnalysisChaptersByVolume(
  chapters: readonly LongBookAnalysisChapter[]
): AnalysisVolumeGroup[] {
  const groups: AnalysisVolumeGroup[] = [];
  for (let index = 0; index < chapters.length; index += 1) {
    const chapter = chapters[index]!;
    const order = index + 1;
    const volume = chapter.volume?.trim() || undefined;
    const current = groups.at(-1);
    if (!current || current.volume !== volume) {
      groups.push({
        key: `${groups.length}:${volume ?? ""}`,
        ...(volume ? { volume } : {}),
        startOrder: order,
        endOrder: order,
        chapterIds: [chapter.id],
        chapterCount: 1,
        firstChapterId: chapter.id
      });
    } else {
      current.endOrder = order;
      current.chapterIds.push(chapter.id);
      current.chapterCount += 1;
    }
  }
  return groups;
}

export function setAnalysisChapterVolumeRange(
  chapters: readonly LongBookAnalysisChapter[],
  startOrder: number,
  endOrder: number,
  volume: string
): LongBookAnalysisChapter[] {
  const { start, end } = normalizeVolumeRange(chapters, startOrder, endOrder);
  const nextVolume = volume.trim();
  if (!nextVolume) throw new Error(t("volumeTitleRequired"));
  if (nextVolume.length > MAX_VOLUME_TITLE_LENGTH) {
    throw new Error(t("volumeTitleTooLong"));
  }
  return normalize(
    chapters.map((chapter, index) => {
      const order = index + 1;
      return order >= start && order <= end
        ? withChapterVolume(chapter, nextVolume)
        : chapter;
    })
  );
}

export function clearAnalysisChapterVolumeRange(
  chapters: readonly LongBookAnalysisChapter[],
  startOrder: number,
  endOrder: number
): LongBookAnalysisChapter[] {
  const { start, end } = normalizeVolumeRange(chapters, startOrder, endOrder);
  return normalize(
    chapters.map((chapter, index) => {
      const order = index + 1;
      return order >= start && order <= end
        ? withChapterVolume(chapter, undefined)
        : chapter;
    })
  );
}

export function mergeAnalysisVolumeGroup(
  chapters: readonly LongBookAnalysisChapter[],
  groupKey: string,
  direction: "previous" | "next"
): LongBookAnalysisChapter[] {
  const groups = groupAnalysisChaptersByVolume(chapters);
  const index = groups.findIndex((group) => group.key === groupKey);
  const group = groups[index];
  if (!group) throw new Error(t("volumeGroupMissing"));
  const adjacent = groups[direction === "previous" ? index - 1 : index + 1];
  if (!adjacent) throw new Error(t("noAdjacentVolume"));
  return normalize(
    chapters.map((chapter, chapterIndex) => {
      const order = chapterIndex + 1;
      return order >= group.startOrder && order <= group.endOrder
        ? withChapterVolume(chapter, adjacent.volume)
        : chapter;
    })
  );
}

export function renameAnalysisChapter(
  chapters: readonly LongBookAnalysisChapter[],
  chapterId: string,
  title: string
): LongBookAnalysisChapter[] {
  const nextTitle = title.trim();
  if (!nextTitle) throw new Error(t("chapterTitleRequired"));
  return normalize(
    chapters.map((chapter) =>
      chapter.id === chapterId ? { ...chapter, title: nextTitle } : chapter
    )
  );
}

export function moveAnalysisChapter(
  chapters: readonly LongBookAnalysisChapter[],
  chapterId: string,
  targetIndex: number
): LongBookAnalysisChapter[] {
  const fromIndex = chapters.findIndex((chapter) => chapter.id === chapterId);
  if (fromIndex < 0) throw new Error(t("moveChapterMissing"));
  const boundedTarget = Math.max(0, Math.min(chapters.length - 1, targetIndex));
  const next = chapters.slice();
  const [chapter] = next.splice(fromIndex, 1);
  if (!chapter) throw new Error(t("moveChapterMissing"));
  next.splice(boundedTarget, 0, chapter);
  return normalize(next);
}

export function deleteAnalysisChapter(
  chapters: readonly LongBookAnalysisChapter[],
  chapterId: string
): LongBookAnalysisChapter[] {
  if (!chapters.some((chapter) => chapter.id === chapterId))
    throw new Error(t("deleteChapterMissing"));
  if (chapters.length <= 1) throw new Error(t("keepOneChapter"));
  return normalize(chapters.filter((chapter) => chapter.id !== chapterId));
}

export function splitAnalysisChapter(
  chapters: readonly LongBookAnalysisChapter[],
  chapterId: string,
  cursor: number,
  secondTitle?: string
): LongBookAnalysisChapter[] {
  const index = chapters.findIndex((chapter) => chapter.id === chapterId);
  const chapter = chapters[index];
  if (!chapter) throw new Error(t("splitChapterMissing"));
  const left = chapter.text.slice(0, cursor).trim();
  const right = chapter.text.slice(cursor).trim();
  if (!left || !right) throw new Error(t("splitCursorRequired"));
  const { rawHeading: _rawHeading, ...chapterWithoutHeading } = chapter;
  const next = chapters.slice();
  next.splice(
    index,
    1,
    { ...chapter, text: left, charCount: left.replace(/\s/gu, "").length },
    {
      ...chapterWithoutHeading,
      id: createId("analysis_chapter"),
      title:
        secondTitle?.trim() ||
        t("chapterContinuation", {
          title: chapter.title
        }),
      text: right,
      charCount: right.replace(/\s/gu, "").length
    }
  );
  return normalize(next);
}

export function resolveMergedChapterTargetId(
  chapters: readonly LongBookAnalysisChapter[],
  chapterId: string,
  direction: "previous" | "next"
): string | undefined {
  const index = chapters.findIndex((chapter) => chapter.id === chapterId);
  if (index < 0) return undefined;
  const adjacentIndex = direction === "previous" ? index - 1 : index + 1;
  if (adjacentIndex < 0 || adjacentIndex >= chapters.length) return undefined;
  return chapters[Math.min(index, adjacentIndex)]?.id;
}

export function mergeAnalysisChapter(
  chapters: readonly LongBookAnalysisChapter[],
  chapterId: string,
  direction: "previous" | "next"
): LongBookAnalysisChapter[] {
  const index = chapters.findIndex((chapter) => chapter.id === chapterId);
  const adjacentIndex = direction === "previous" ? index - 1 : index + 1;
  const chapter = chapters[index];
  const adjacent = chapters[adjacentIndex];
  if (!chapter || !adjacent) throw new Error(t("noAdjacentChapter"));
  const first = direction === "previous" ? adjacent : chapter;
  const second = direction === "previous" ? chapter : adjacent;
  const recoveredHeading = second.rawHeading?.trimEnd();
  const text = recoveredHeading?.trim()
    ? `${first.text.trim()}\n${recoveredHeading}\n${second.text.trim()}`
    : `${first.text.trim()}\n\n${second.text.trim()}`;
  if (text.length > LONG_BOOK_ANALYSIS_MAX_CHAPTER_CHARACTERS) {
    throw new Error(t("mergedChapterTooLong"));
  }
  const next = chapters.slice();
  next.splice(Math.min(index, adjacentIndex), 2, {
    ...first,
    text,
    charCount: text.replace(/\s/gu, "").length
  });
  return normalize(next);
}

export interface UndoKeydownLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  defaultPrevented?: boolean;
  isComposing?: boolean;
  target?: unknown;
}

export function isEditableUndoTarget(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const element = target as {
    tagName?: unknown;
    readOnly?: unknown;
    isContentEditable?: unknown;
  };
  if (element.isContentEditable === true) return true;
  const tag =
    typeof element.tagName === "string" ? element.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "SELECT") return true;
  if (tag === "TEXTAREA") return element.readOnly !== true;
  return false;
}

export function shouldHandleChapterCorrectionUndoKeydown(
  event: UndoKeydownLike,
  canUndo: boolean
): boolean {
  if (!canUndo || event.defaultPrevented || event.isComposing) return false;
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) {
    return false;
  }
  if (event.key.toLowerCase() !== "z") return false;
  return !isEditableUndoTarget(event.target);
}
