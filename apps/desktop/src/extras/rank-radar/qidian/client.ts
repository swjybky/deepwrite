import { RankBookSchema, type RankBook } from "@deepwrite/contracts";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import {
  RankSourceError,
  type RankCategoryBoard,
  type RankFetch,
  type RankPlatformSource,
  type RankScan,
  type RankScanTarget
} from "../platform";
import { createPageReader } from "../read-page";

/**
 * Only the pages below `/rank/` and `/book/`: robots.txt excludes the paging
 * interface, so every board stops at the 20 books its page contains.
 */
const ORIGIN = "https://m.qidian.com";
const BOOK_GAP_MS = 250;
const ALL_CATEGORIES = "-1";

const text = z.union([z.string(), z.number()]).transform(String);
const RankPageSchema = z.object({
  records: z.array(
    z.object({
      bid: text,
      bName: z.string().trim().min(1),
      bAuth: z.string().catch(""),
      desc: z.string().catch(""),
      cnt: z.string().catch(""),
      rankNum: z.coerce.number().int().positive(),
      rankCnt: z.string().optional()
    })
  ),
  filters: z.array(
    z.object({
      key: z.string(),
      selectedIndex: z.number().int().nonnegative().catch(0),
      items: z.array(z.object({ text: z.string(), value: text }))
    })
  )
});
type RankPage = z.infer<typeof RankPageSchema>;
const BookPageSchema = z.object({
  bookInfo: z.object({
    collect: z.coerce.number().int().nonnegative(),
    wordsCnt: z.coerce.number().int().nonnegative(),
    bookStatus: z.string().catch(""),
    updTimes: z.coerce.number().int().nonnegative().catch(0),
    desc: z.string().catch("")
  })
});

function formatError(message: string, cause?: unknown): RankSourceError {
  return new RankSourceError("format", message, { cause });
}

/** The data Qidian renders its mobile pages from. */
function pageData<T>(html: string, schema: z.ZodType<T>, page: string): T {
  const json =
    /<script id="vite-plugin-ssr_pageContext" type="application\/json">([\s\S]*?)<\/script>/.exec(
      html
    )?.[1];
  if (!json) throw formatError(`起点${page}缺少数据。`);
  try {
    return z
      .object({
        pageContext: z.object({ pageProps: z.object({ pageData: schema }) })
      })
      .parse(JSON.parse(json)).pageContext.pageProps.pageData;
  } catch (error) {
    throw formatError(`起点${page}无法解析。`, error);
  }
}

/** `6.43万月票` is 64300; NaN when there is no number. */
export function qidianAmount(display: string): number {
  const match = /^([\d.]+)\s*([万亿])?/.exec(display.trim());
  if (!match) return Number.NaN;
  const unit = match[2] === "亿" ? 1e8 : match[2] === "万" ? 1e4 : 1;
  return Math.round(Number(match[1]) * unit);
}

function plainText(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

function toBook(
  record: RankPage["records"][number],
  details: Pick<RankBook, "score"> & Partial<RankBook>
): RankBook {
  return RankBookSchema.parse({
    bookId: record.bid,
    title: record.bName,
    author: record.bAuth.trim(),
    intro: plainText(record.desc),
    words: qidianAmount(record.cnt) || 0,
    finished: null,
    position: record.rankNum,
    positionDelta: 0,
    updatedAt: 0,
    url: `https://www.qidian.com/book/${record.bid}/`,
    coverUrl: `https://bookcover.yuewen.com/qdbimg/349573/${record.bid}/180`,
    ...details
  });
}

export function createQidianSource(
  fetch: RankFetch,
  options: { now?: () => number; bookGapMs?: number } = {}
): RankPlatformSource {
  const { now = Date.now, bookGapMs = BOOK_GAP_MS } = options;
  const read = createPageReader(fetch, {
    name: "起点",
    headers: {
      // The mobile site sends desktop browsers on to the desktop site.
      "User-Agent":
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36"
    }
  });

  async function readRank(path: string): Promise<RankPage> {
    return pageData(
      await read(`${ORIGIN}/rank/${path}`),
      RankPageSchema,
      "榜单页"
    );
  }

  /** Tickets restart every month, so last month's board comes along. */
  async function monthlyBooks(categoryId: string) {
    const page = await readRank(`yuepiao/catid${categoryId}/`);
    const months = page.filters.find(({ key }) => key === "yearmonth");
    const lastMonth = months?.items[months.selectedIndex + 1]?.value;
    const tickets = ({ rankCnt = "" }: RankPage["records"][number]) =>
      qidianAmount(rankCnt);
    const before = lastMonth
      ? (await readRank(`yuepiao/catid${categoryId}/${lastMonth}/`)).records
      : undefined;
    const ranks = new Map(before?.map(({ bid, rankNum }) => [bid, rankNum]));
    return {
      books: page.records.map((record) =>
        toBook(record, {
          score: tickets(record),
          positionDelta:
            (ranks.get(record.bid) ?? record.rankNum) - record.rankNum
        })
      ),
      ...(before
        ? {
            previous: before.map((record): [string, number] => [
              record.bid,
              tickets(record)
            ])
          }
        : {})
    };
  }

  /** The board has no numbers; each book's own page counts collections. */
  async function signedBooks(categoryId: string) {
    const { records } = await readRank(`sign/catid${categoryId}/`);
    const books: RankBook[] = [];
    for (const record of records) {
      const html = await read(`${ORIGIN}/book/${record.bid}/`).catch(
        (error: unknown) => {
          // Taken down after the board was made.
          if (error instanceof RankSourceError && error.status === 404) return;
          throw error;
        }
      );
      await delay(bookGapMs);
      if (html === undefined) continue;
      const { bookInfo } = pageData(html, BookPageSchema, "书籍页");
      books.push(
        toBook(record, {
          score: bookInfo.collect,
          words: bookInfo.wordsCnt,
          finished: bookInfo.bookStatus
            ? bookInfo.bookStatus.startsWith("完")
            : null,
          updatedAt: bookInfo.updTimes * 1000,
          ...(bookInfo.desc ? { intro: plainText(bookInfo.desc) } : {})
        })
      );
    }
    return { books };
  }

  return {
    id: "qidian",
    async openScan(): Promise<RankScan> {
      const { filters } = await readRank("yuepiao/");
      const categories = filters
        .find(({ key }) => key === "catId")
        ?.items.filter(({ value }) => value !== ALL_CATEGORIES);
      if (!categories?.length) throw formatError("起点分类目录无法解析。");
      // The pages carry no time of their own; one scan is one moment.
      const publishedAt = now();
      return {
        targets: (["monthly", "signed"] as const).flatMap((board) =>
          categories.map((category): RankScanTarget => ({
            board,
            categoryId: category.value,
            categoryName: category.text
          }))
        ),
        async fetch({ board, categoryId, categoryName }) {
          const load = board === "monthly" ? monthlyBooks : signedBooks;
          try {
            const loaded = await load(categoryId);
            return {
              categoryId,
              categoryName,
              publishedAt,
              ...loaded
            } satisfies RankCategoryBoard;
          } catch (error) {
            if (error instanceof RankSourceError) throw error;
            throw formatError(`起点「${categoryName}」榜单无法解析。`, error);
          }
        }
      };
    }
  };
}
