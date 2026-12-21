import { describe, expect, it } from "vitest";
import {
  DEFAULT_MODEL_USAGE_HISTORICAL_WINDOW,
  effectiveModelLastUsedAt,
  parseModelUsageHistoricalWindow,
  partitionModelUsageRows,
  type FoldableModelUsageRow
} from "./modelUsageHistoryFold";

interface TestRow extends FoldableModelUsageRow {
  id: string;
}

const NOW = "2026-12-20T12:00:00.000Z";
const hoursAgo = (hours: number) =>
  new Date(Date.parse(NOW) - hours * 60 * 60 * 1_000).toISOString();
const daysAgo = (days: number) => hoursAgo(days * 24);

const SAMPLE_ROWS: readonly TestRow[] = [
  { id: "current-unused", status: "current" },
  { id: "faux-unused", status: "faux" },
  { id: "hist-12h", status: "historical", lastUsedAt: hoursAgo(12) },
  {
    id: "hist-3d",
    status: "historical",
    overallLastUsedAt: daysAgo(3)
  },
  {
    id: "hist-15d",
    status: "historical",
    lastUsedAt: daysAgo(15),
    overallLastUsedAt: daysAgo(15)
  },
  {
    id: "hist-45d",
    status: "historical",
    overallLastUsedAt: daysAgo(45)
  },
  { id: "hist-never", status: "historical" }
];

describe("modelUsageHistoryFold", () => {
  it("normalizes persisted historical windows with a 7d default", () => {
    expect(DEFAULT_MODEL_USAGE_HISTORICAL_WINDOW).toBe("7d");
    expect(parseModelUsageHistoricalWindow("24h")).toBe("24h");
    expect(parseModelUsageHistoricalWindow("7d")).toBe("7d");
    expect(parseModelUsageHistoricalWindow("30d")).toBe("30d");
    expect(parseModelUsageHistoricalWindow("all")).toBe("all");
    expect(parseModelUsageHistoricalWindow("invalid")).toBe("7d");
    expect(parseModelUsageHistoricalWindow(null)).toBe("7d");
  });

  it("folds only historical models outside the selected window while keeping current and faux models visible", () => {
    const by24h = partitionModelUsageRows(SAMPLE_ROWS, "24h", NOW);
    expect(by24h.visible.map((row) => row.id)).toEqual([
      "current-unused",
      "faux-unused",
      "hist-12h"
    ]);
    expect(by24h.folded.map((row) => row.id)).toEqual([
      "hist-3d",
      "hist-15d",
      "hist-45d",
      "hist-never"
    ]);

    const by7d = partitionModelUsageRows(SAMPLE_ROWS, "7d", NOW);
    expect(by7d.visible.map((row) => row.id)).toEqual([
      "current-unused",
      "faux-unused",
      "hist-12h",
      "hist-3d"
    ]);
    expect(by7d.folded.map((row) => row.id)).toEqual([
      "hist-15d",
      "hist-45d",
      "hist-never"
    ]);

    const by30d = partitionModelUsageRows(SAMPLE_ROWS, "30d", NOW);
    expect(by30d.visible.map((row) => row.id)).toEqual([
      "current-unused",
      "faux-unused",
      "hist-12h",
      "hist-3d",
      "hist-15d"
    ]);
    expect(by30d.folded.map((row) => row.id)).toEqual([
      "hist-45d",
      "hist-never"
    ]);

    const byAll = partitionModelUsageRows(SAMPLE_ROWS, "all", NOW);
    expect(byAll.visible).toHaveLength(SAMPLE_ROWS.length);
    expect(byAll.folded).toEqual([]);
  });

  it("treats exact cutoff timestamps as visible and falls back to all visible on invalid reference time", () => {
    const exactCutoff: TestRow = {
      id: "hist-exact-7d",
      status: "historical",
      lastUsedAt: daysAgo(7)
    };
    const justBefore: TestRow = {
      id: "hist-over-7d",
      status: "historical",
      lastUsedAt: new Date(Date.parse(daysAgo(7)) - 1).toISOString()
    };
    const partitioned = partitionModelUsageRows(
      [exactCutoff, justBefore],
      "7d",
      NOW
    );
    expect(partitioned.visible.map((row) => row.id)).toEqual(["hist-exact-7d"]);
    expect(partitioned.folded.map((row) => row.id)).toEqual(["hist-over-7d"]);

    const invalidRef = partitionModelUsageRows(
      [exactCutoff, justBefore],
      "24h",
      "not-a-date"
    );
    expect(invalidRef.visible).toHaveLength(2);
    expect(invalidRef.folded).toEqual([]);
  });

  it("prefers in-range lastUsedAt and falls back to overallLastUsedAt", () => {
    expect(
      effectiveModelLastUsedAt({
        lastUsedAt: hoursAgo(2),
        overallLastUsedAt: daysAgo(3)
      })
    ).toBe(hoursAgo(2));
    expect(effectiveModelLastUsedAt({ overallLastUsedAt: daysAgo(3) })).toBe(
      daysAgo(3)
    );
    expect(effectiveModelLastUsedAt({})).toBeUndefined();
  });
});
