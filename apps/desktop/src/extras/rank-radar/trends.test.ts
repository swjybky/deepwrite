import { describe, expect, it } from "vitest";
import type { RankBook } from "@deepwrite/contracts";
import {
  baselineCandidates,
  beijingDay,
  bookRows,
  summarizeCategory
} from "./trends";

function book(position: number, reads: number): RankBook {
  return {
    bookId: `b${position}`,
    title: `书${position}`,
    author: "作者",
    intro: "",
    reads,
    words: 1,
    finished: false,
    position,
    positionDelta: 0,
    updatedAt: 0,
    url: "",
    coverUrl: ""
  };
}

function category(books: RankBook[]) {
  return { categoryId: "1", categoryName: "甲", publishedAt: 1, books };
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
    expect(summarizeCategory(category(books), baseline)).toMatchObject({
      bookCount: 40,
      heat: 6000,
      heatChange: 1,
      entryReads: 200
    });
  });

  it("leaves unknown values empty instead of inventing zeros", () => {
    expect(summarizeCategory(category([book(1, 50)]), undefined)).toMatchObject(
      { heat: 50, heatChange: null, entryReads: null }
    );
    expect(
      summarizeCategory(category([book(1, 50)]), [["b1", 0]]).heatChange
    ).toBeNull();
    expect(
      bookRows([book(1, 50)], undefined).map(({ readsChange, isNew }) => [
        readsChange,
        isNew
      ])
    ).toEqual([[null, false]]);
  });

  it("separates growth from new entries", () => {
    expect(
      bookRows([book(1, 50), book(2, 40)], [["b1", 60]]).map(
        ({ readsChange, isNew }) => [readsChange, isNew]
      )
    ).toEqual([
      [-10, false],
      [null, true]
    ]);
  });
});
