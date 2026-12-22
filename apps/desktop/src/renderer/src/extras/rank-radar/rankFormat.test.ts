import {
  RANK_BOARDS,
  type RankBookRow,
  type RankCategorySummary
} from "@deepwrite/contracts";
import { describe, expect, it } from "vitest";
import {
  formatChange,
  formatCount,
  formatDateTime,
  formatDay,
  formatPercent,
  formatPoints,
  formatShare,
  rankMarkdown,
  sortCategories
} from "./rankFormat";

function category(
  categoryId: string,
  heat: number,
  heatChange: number | null,
  entryScore: number | null
): RankCategorySummary {
  return {
    categoryId,
    categoryName: categoryId,
    bookCount: entryScore === null ? 12 : 100,
    heat,
    heatShare: 0.168,
    heatChange,
    entryScore
  };
}

describe("rank formatting", () => {
  it("formats readers, changes and Beijing time", () => {
    expect([9876, 12_345, 1_234_567].map(formatCount)).toEqual([
      "9876",
      "1.2万",
      "123万"
    ]);
    expect([null, 0, 3356, -10_000].map(formatChange)).toEqual([
      "—",
      "0",
      "+3356",
      "−1.0万"
    ]);
    expect([null, 0.0004, 0.248, -0.05].map(formatPercent)).toEqual([
      "—",
      "0.0%",
      "+24.8%",
      "−5.0%"
    ]);
    expect(formatShare(0.1684)).toBe("16.8%");
    expect([null, 0.029, -0.0021].map(formatPoints)).toEqual([
      "—",
      "+2.9点",
      "−0.2点"
    ]);
    expect(formatDateTime(new Date(2026, 11, 22, 0, 30).getTime())).toBe(
      "12-22 00:30"
    );
    expect(formatDay(Date.parse("2026-12-21T16:30:00Z"))).toBe("12-22");
  });

  it("ranks short boards and missing values last by trend", () => {
    const list = [
      category("short", 90, 2, null),
      category("none", 80, null, 5),
      category("down", 70, -0.1, 9),
      category("up", 60, 0.3, 7)
    ];
    const ids = (sort: "heat" | "change" | "entry") =>
      sortCategories(list, sort).map(({ categoryId }) => categoryId);
    expect(ids("heat")).toEqual(["short", "none", "down", "up"]);
    expect(ids("change")).toEqual(["up", "down", "short", "none"]);
    expect(ids("entry")).toEqual(["down", "up", "none", "short"]);
  });

  it("writes only known facts into the assistant attachment", () => {
    const book: RankBookRow = {
      bookId: "1",
      title: "测试书",
      author: "作者",
      intro: "一句简介",
      score: 50_000,
      words: 120_000,
      finished: true,
      position: 1,
      positionDelta: 0,
      updatedAt: 0,
      url: "",
      coverUrl: "",
      previousScore: null,
      isNew: false
    };
    const markdown = (baselineDays: number | null, row: RankBookRow) =>
      rankMarkdown({
        heading: "番茄女频新书榜·甲",
        definition: RANK_BOARDS.female_new,
        metric: "在读",
        updatedAt: null,
        baselineDays,
        summary: category("甲", 50_000, baselineDays ? 0.1 : null, null),
        books: [row]
      });
    expect(markdown(null, book)).toBe(
      "# 番茄女频新书榜·甲\n\n- 前 30 名在读合计：5.0万\n\n## 1. 测试书\n\n作者 · 在读 5.0万 · 12.0万字 · 已完结\n\n一句简介\n"
    );
    expect(markdown(6, { ...book, previousScore: 48_000 })).toContain(
      "近 6 日 +2000"
    );
    expect(markdown(6, { ...book, isNew: true })).toContain("新上榜");
    expect(
      rankMarkdown({
        heading: "起点月票榜·甲",
        definition: RANK_BOARDS.monthly,
        metric: "月票",
        updatedAt: null,
        baselineDays: null,
        summary: category("甲", 50_000, 0.029, 900),
        books: [{ ...book, finished: null, previousScore: 81_000 }]
      })
    ).toBe(
      "# 起点月票榜·甲\n\n- 前 20 名月票合计：5.0万\n- 占全部分类月票的比例：16.8%\n- 占比较上月变化：+2.9点（百分点）\n- 第 20 名月票：900\n\n## 1. 测试书\n\n作者 · 月票 5.0万 · 上月 8.1万 · 12.0万字\n\n一句简介\n"
    );
  });
});
