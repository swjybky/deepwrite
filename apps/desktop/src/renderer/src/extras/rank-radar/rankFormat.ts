import type { RankBookRow, RankCategorySummary } from "@deepwrite/contracts";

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

/** Short boards have no comparable threshold, so they never lead a trend. */
export function sortCategories(
  categories: readonly RankCategorySummary[],
  sort: RankSort
): RankCategorySummary[] {
  const value = (category: RankCategorySummary): number => {
    if (sort === "heat") return category.heat;
    if (category.entryReads === null) return Number.NEGATIVE_INFINITY;
    return sort === "entry"
      ? category.entryReads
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
  updatedAt: number | null;
  baselineDays: number | null;
  summary: RankCategorySummary;
  books: readonly RankBookRow[];
}): string {
  const { summary, baselineDays } = options;
  const facts = [
    ...(options.updatedAt === null
      ? []
      : [`榜单时间：${formatDateTime(options.updatedAt)}`]),
    `前 30 名在读合计：${formatCount(summary.heat)}`,
    ...(baselineDays === null || summary.heatChange === null
      ? []
      : [`近 ${baselineDays} 日变化：${formatPercent(summary.heatChange)}`]),
    ...(summary.entryReads === null
      ? []
      : [`第 30 名在读：${formatCount(summary.entryReads)}`])
  ];
  const books = options.books.map((book) => {
    const trend = book.isNew
      ? "新上榜"
      : book.readsChange === null
        ? undefined
        : `近 ${baselineDays} 日 ${formatChange(book.readsChange)}`;
    return [
      `## ${book.position}. ${book.title || "书名无法识别"}`,
      [
        book.author,
        `在读 ${formatCount(book.reads)}`,
        trend,
        `${formatCount(book.words)}字`,
        book.finished ? "已完结" : "连载中"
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
