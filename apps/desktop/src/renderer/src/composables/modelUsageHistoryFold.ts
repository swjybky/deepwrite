export const MODEL_USAGE_HISTORICAL_WINDOWS = [
  "24h",
  "7d",
  "30d",
  "all"
] as const;

export type ModelUsageHistoricalWindow =
  (typeof MODEL_USAGE_HISTORICAL_WINDOWS)[number];

export const DEFAULT_MODEL_USAGE_HISTORICAL_WINDOW: ModelUsageHistoricalWindow =
  "7d";

export const MODEL_USAGE_HISTORICAL_WINDOW_STORAGE_KEY =
  "deepwrite:model-usage-historical-window";

const WINDOW_DURATION_MS: Record<
  Exclude<ModelUsageHistoricalWindow, "all">,
  number
> = {
  "24h": 24 * 60 * 60 * 1_000,
  "7d": 7 * 24 * 60 * 60 * 1_000,
  "30d": 30 * 24 * 60 * 60 * 1_000
};

export interface FoldableModelUsageRow {
  status: "current" | "historical" | "faux";
  lastUsedAt?: string | undefined;
  overallLastUsedAt?: string | undefined;
}

export interface PartitionedModelUsageRows<T> {
  visible: T[];
  folded: T[];
}

export function parseModelUsageHistoricalWindow(
  value: unknown
): ModelUsageHistoricalWindow {
  return typeof value === "string" &&
    (MODEL_USAGE_HISTORICAL_WINDOWS as readonly string[]).includes(value)
    ? (value as ModelUsageHistoricalWindow)
    : DEFAULT_MODEL_USAGE_HISTORICAL_WINDOW;
}

export function effectiveModelLastUsedAt(
  row: Pick<FoldableModelUsageRow, "lastUsedAt" | "overallLastUsedAt">
): string | undefined {
  return row.lastUsedAt ?? row.overallLastUsedAt;
}

export function partitionModelUsageRows<T extends FoldableModelUsageRow>(
  rows: readonly T[],
  window: ModelUsageHistoricalWindow,
  referenceAt: string
): PartitionedModelUsageRows<T> {
  if (window === "all") {
    return { visible: [...rows], folded: [] };
  }
  const referenceMs = Date.parse(referenceAt);
  if (!Number.isFinite(referenceMs)) {
    return { visible: [...rows], folded: [] };
  }
  const cutoffMs = referenceMs - WINDOW_DURATION_MS[window];
  const visible: T[] = [];
  const folded: T[] = [];
  for (const row of rows) {
    if (row.status !== "historical") {
      visible.push(row);
      continue;
    }
    const lastUsed = effectiveModelLastUsedAt(row);
    const lastUsedMs = lastUsed ? Date.parse(lastUsed) : Number.NaN;
    if (Number.isFinite(lastUsedMs) && lastUsedMs >= cutoffMs) {
      visible.push(row);
    } else {
      folded.push(row);
    }
  }
  return { visible, folded };
}
