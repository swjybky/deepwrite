import type {
  RankBoardDefinition,
  RankBook,
  RankBookRow,
  RankCategorySummary
} from "@deepwrite/contracts";
import type { RankCategoryBoard, RankSnapshotBooks } from "./platform";

const DAY_MS = 86_400_000;
const BASELINE_DAYS = 7;
const BASELINE_MIN_DAYS = 3;
const BASELINE_MAX_DAYS = 10;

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

/** Growth over equally many books: boards can be shorter on either side. */
function growth(
  scores: readonly number[],
  before: readonly number[]
): number | null {
  const comparable = Math.min(scores.length, before.length);
  const earlier = sum(before.slice(0, comparable));
  return earlier > 0
    ? (sum(scores.slice(0, comparable)) - earlier) / earlier
    : null;
}

export function summarizeCategories(
  categories: readonly RankCategoryBoard[],
  comparedBooks: (category: RankCategoryBoard) => RankSnapshotBooks | undefined,
  { headSize, compares }: RankBoardDefinition
): RankCategorySummary[] {
  const heads = categories.map((category) => ({
    category,
    scores: category.books.slice(0, headSize).map(({ score }) => score),
    before: comparedBooks(category)
      ?.slice(0, headSize)
      .map(([, score]) => score)
  }));
  const total = sum(heads.flatMap(({ scores }) => scores));
  const totalBefore = sum(heads.flatMap(({ before }) => before ?? []));
  return heads.map(({ category, scores, before }) => {
    const heat = sum(scores);
    const heatShare = total > 0 ? heat / total : 0;
    const shareChange =
      before && total > 0 && totalBefore > 0
        ? heatShare - sum(before) / totalBefore
        : null;
    return {
      categoryId: category.categoryId,
      categoryName: category.categoryName,
      bookCount: category.books.length,
      heat,
      heatShare,
      heatChange:
        compares === "month" ? shareChange : growth(scores, before ?? []),
      entryScore: scores[headSize - 1] ?? null
    };
  });
}

export function bookRows(
  books: readonly RankBook[],
  compared: RankSnapshotBooks | undefined
): RankBookRow[] {
  const before = new Map(compared);
  return books.map((book) => {
    const previousScore = before.get(book.bookId) ?? null;
    return {
      ...book,
      previousScore,
      isNew: compared !== undefined && previousScore === null
    };
  });
}
