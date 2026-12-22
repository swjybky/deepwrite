import { describe, expect, it } from "vitest";
import { RANK_BOARDS, type RankBook } from "@deepwrite/contracts";
import type { RankCategoryBoard, RankSnapshotBooks } from "./platform";
import {
  baselineCandidates,
  beijingDay,
  bookRows,
  summarizeCategories
} from "./trends";

function book(position: number, score: number): RankBook {
  return {
    bookId: `b${position}`,
    title: `书${position}`,
    author: "作者",
    intro: "",
    score,
    words: 1,
    finished: false,
    position,
    positionDelta: 0,
    updatedAt: 0,
    url: "",
    coverUrl: ""
  };
}

function category(books: RankBook[], categoryId = "1"): RankCategoryBoard {
  return { categoryId, categoryName: "甲", publishedAt: 1, books };
}

function summarizeWeek(books: RankBook[], baseline?: RankSnapshotBooks) {
  return summarizeCategories(
    [category(books)],
    () => baseline,
    RANK_BOARDS.female_new
  )[0]!;
}

describe("rank trends", () => {
  it("dates boards by Beijing time", () => {
    expect(beijingDay(Date.parse("2026-12-21T15:59:00Z"))).toBe("2026-12-21");
    expect(beijingDay(Date.parse("2026-12-21T16:00:00Z"))).toBe("2026-12-22");
  });

  it("prefers a week-old snapshot and tolerates missing days", () => {
    const today = "2026-12-22";
    expect(
      baselineCandidates(["2026-12-14", "2026-12-15", "2026-12-20"], today)[0]
    ).toBe("2026-12-15");
    expect(baselineCandidates(["2026-12-12", "2026-12-17"], today)).toEqual([
      "2026-12-17",
      "2026-12-12"
    ]);
    expect(
      baselineCandidates(["2026-12-11", "2026-12-20", today], today)
    ).toEqual([]);
  });

  it("sums the top 30 and compares equally long boards", () => {
    const books = Array.from({ length: 40 }, (_, index) =>
      book(index + 1, 200)
    );
    const baseline = books
      .slice(0, 20)
      .map(({ bookId }): [string, number] => [bookId, 100]);
    expect(summarizeWeek(books, baseline)).toMatchObject({
      bookCount: 40,
      heat: 6000,
      heatChange: 1,
      entryScore: 200
    });
  });

  it("compares monthly boards by share of all categories", () => {
    const previous: Record<string, RankSnapshotBooks> = {
      up: [["x", 100]],
      down: [["y", 300]]
    };
    const rows = (before: typeof previous) =>
      summarizeCategories(
        [category([book(1, 40)], "up"), category([book(1, 60)], "down")],
        ({ categoryId }) => before[categoryId],
        RANK_BOARDS.monthly
      ).map(({ heatShare, heatChange }) => [
        heatShare,
        heatChange && Number(heatChange.toFixed(4))
      ]);
    // Fewer tickets than last month's whole count, yet a larger share.
    expect(rows(previous)).toEqual([
      [0.4, 0.15],
      [0.6, -0.15]
    ]);
    expect(rows({})).toEqual([
      [0.4, null],
      [0.6, null]
    ]);
  });

  it("has no shares while a new month has no tickets yet", () => {
    expect(
      summarizeCategories([category([])], () => [["x", 1]], RANK_BOARDS.monthly)
    ).toMatchObject([
      { bookCount: 0, heat: 0, heatShare: 0, heatChange: null }
    ]);
  });

  it("leaves unknown values empty instead of inventing zeros", () => {
    expect(summarizeWeek([book(1, 50)])).toMatchObject({
      heat: 50,
      heatChange: null,
      entryScore: null
    });
    expect(summarizeWeek([book(1, 50)], [["b1", 0]]).heatChange).toBeNull();
    expect(
      bookRows([book(1, 50)], undefined).map(({ previousScore, isNew }) => [
        previousScore,
        isNew
      ])
    ).toEqual([[null, false]]);
  });

  it("separates growth from new entries", () => {
    expect(
      bookRows([book(1, 50), book(2, 40)], [["b1", 60]]).map(
        ({ previousScore, isNew }) => [previousScore, isNew]
      )
    ).toEqual([
      [60, false],
      [null, true]
    ]);
  });
});
