import type {
  RankBoardDefinition,
  RankBookRow,
  RankCategorySummary
} from "@deepwrite/contracts";

export type RankSort = "heat" | "change" | "entry";

/** Book dates come from the platform, which counts days in Beijing time. */
export function formatDay(time: number): string {
  return new Date(time + 8 * 3_600_000).toISOString().slice(5, 10);
}

/** The board's own time, on this computer's clock: 12-22 12:40. */
export function formatDateTime(time: number): string {
  return new Date(time)
    .toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short" })
    .slice(5);
}

export function formatCount(value: number): string {
  if (value >= 1_000_000) return `${Math.round(value / 10_000)}万`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1)}万`;
  return String(value);
}

function signed(value: number, text: string): string {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${text}`;
}

export function formatChange(value: number | null): string {
  return value === null ? "—" : signed(value, formatCount(Math.abs(value)));
}

export function formatPercent(value: number | null): string {
  if (value === null) return "—";
  const percent = Number((value * 100).toFixed(1));
  return signed(percent, `${Math.abs(percent).toFixed(1)}%`);
}

/** Part of the whole board: 0.168 is 16.8%. */
export function formatShare(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

/** Movement of a share, in percentage points. */
export function formatPoints(value: number | null): string {
  if (value === null) return "—";
  const points = Number((value * 100).toFixed(1));
  return signed(points, `${Math.abs(points).toFixed(1)}点`);
}

export function scoreChange(book: RankBookRow): number | null {
  return book.previousScore === null ? null : book.score - book.previousScore;
}

/** Short boards have no comparable threshold, so they never lead a trend. */
export function sortCategories(
  categories: readonly RankCategorySummary[],
  sort: RankSort
): RankCategorySummary[] {
  const value = (category: RankCategorySummary): number => {
    if (sort === "heat") return category.heat;
    if (category.entryScore === null) return Number.NEGATIVE_INFINITY;
    return sort === "entry"
      ? category.entryScore
      : (category.heatChange ?? Number.NEGATIVE_INFINITY);
  };
  return [...categories].sort((left, right) => {
    const a = value(left);
    const b = value(right);
    return a === b ? right.heat - left.heat : b - a;
  });
}

/** The board as a Markdown file for the chat assistant. */
export function rankMarkdown(options: {
  heading: string;
  definition: RankBoardDefinition;
  /** What the board counts, as the page calls it. */
  metric: string;
  updatedAt: number | null;
  baselineDays: number | null;
  summary: RankCategorySummary;
  books: readonly RankBookRow[];
}): string {
  const { summary, baselineDays, metric } = options;
  const { headSize, compares } = options.definition;
  const monthly = compares === "month";
  const change =
    summary.heatChange === null
      ? undefined
      : monthly
        ? `占比较上月变化：${formatPoints(summary.heatChange)}（百分点）`
        : `近 ${baselineDays} 日变化：${formatPercent(summary.heatChange)}`;
  const facts = [
    ...(options.updatedAt === null
      ? []
      : [`榜单时间：${formatDateTime(options.updatedAt)}`]),
    `前 ${headSize} 名${metric}合计：${formatCount(summary.heat)}`,
    ...(monthly
      ? [`占全部分类${metric}的比例：${formatShare(summary.heatShare)}`]
      : []),
    ...(change ? [change] : []),
    ...(summary.entryScore === null
      ? []
      : [`第 ${headSize} 名${metric}：${formatCount(summary.entryScore)}`])
  ];
  const books = options.books.map((book) => {
    const trend = book.isNew
      ? "新上榜"
      : book.previousScore === null
        ? undefined
        : monthly
          ? `上月 ${formatCount(book.previousScore)}`
          : `近 ${baselineDays} 日 ${formatChange(scoreChange(book))}`;
    return [
      `## ${book.position}. ${book.title || "书名无法识别"}`,
      [
        book.author,
        `${metric} ${formatCount(book.score)}`,
        trend,
        `${formatCount(book.words)}字`,
        book.finished === null ? undefined : book.finished ? "已完结" : "连载中"
      ]
        .filter(Boolean)
        .join(" · "),
      book.intro
    ]
      .filter(Boolean)
      .join("\n\n");
  });
  return `${[
    `# ${options.heading}`,
    facts.map((fact) => `- ${fact}`).join("\n"),
    ...books
  ].join("\n\n")}\n`;
}
