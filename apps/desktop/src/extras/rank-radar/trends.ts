import {
  RANK_HEAD_SIZE,
  type RankBook,
  type RankBookRow,
  type RankCategorySummary
} from "@deepwrite/contracts";
import type { RankCategoryBoard } from "./platform";

const DAY_MS = 86_400_000;
const BASELINE_DAYS = 7;
const BASELINE_MIN_DAYS = 3;
const BASELINE_MAX_DAYS = 10;

/** Book id and readers, in board order. */
export type RankSnapshotBooks = [bookId: string, reads: number][];

/** Boards follow Beijing time, whatever this computer's time zone is. */
export function beijingDay(time: number): string {
  return new Date(time + 8 * 3_600_000).toISOString().slice(0, 10);
}

export function daysBetween(earlier: string, later: string): number {
  return Math.round((Date.parse(later) - Date.parse(earlier)) / DAY_MS);
}

/** Comparable snapshot days, closest to a week ago first. */
export function baselineCandidates(
  days: readonly string[],
  today: string
): string[] {
  const distance = (day: string): number =>
    Math.abs(daysBetween(day, today) - BASELINE_DAYS);
  return days
    .filter((day) => {
      const age = daysBetween(day, today);
      return age >= BASELINE_MIN_DAYS && age <= BASELINE_MAX_DAYS;
    })
    .sort(
      (left, right) =>
        distance(left) - distance(right) || left.localeCompare(right)
    );
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

export function summarizeCategory(
  category: RankCategoryBoard,
  baseline: RankSnapshotBooks | undefined
): RankCategorySummary {
  const head = category.books
    .slice(0, RANK_HEAD_SIZE)
    .map(({ reads }) => reads);
  // Boards can be shorter on either side: compare the same number of books.
  const comparable = Math.min(head.length, baseline?.length ?? 0);
  const before = sum(
    (baseline ?? []).slice(0, comparable).map(([, reads]) => reads)
  );
  return {
    categoryId: category.categoryId,
    categoryName: category.categoryName,
    bookCount: category.books.length,
    heat: sum(head),
    heatChange:
      before > 0 ? (sum(head.slice(0, comparable)) - before) / before : null,
    entryReads: head[RANK_HEAD_SIZE - 1] ?? null
  };
}

export function bookRows(
  books: readonly RankBook[],
  baseline: RankSnapshotBooks | undefined
): RankBookRow[] {
  const before = new Map(baseline);
  return books.map((book) => {
    const reads = before.get(book.bookId);
    return {
      ...book,
      readsChange: reads === undefined ? null : book.reads - reads,
      isNew: baseline !== undefined && reads === undefined
    };
  });
}
