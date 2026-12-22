import { RankBookSchema, type RankBook } from "@deepwrite/contracts";
import { z } from "zod";
import {
  RankSourceError,
  type RankCategoryBoard,
  type RankFetch,
  type RankPlatformSource,
  type RankScan,
  type RankScanTarget
} from "../platform";
import {
  FANQIE_GLYPH_FONT,
  UNREADABLE_CHARACTER,
  decodeFanqieText
} from "./glyph-table";

const ORIGIN = "https://fanqienovel.com";
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_LENGTH = 8 * 1024 * 1024;
const FONT_CHECK_SAMPLES = 3;
const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
  Referer: `${ORIGIN}/rank`
};

const CategoryListSchema = z
  .array(
    z.object({
      id: z.union([z.string(), z.number()]).transform(String),
      name: z.string().trim().min(1)
    })
  )
  .min(1);
const DirectorySchema = z.object({
  male: CategoryListSchema,
  female: CategoryListSchema
});

const count = z.coerce.number().int().nonnegative();
const RawBookSchema = z.object({
  bookId: z.union([z.string(), z.number()]).transform(String),
  bookName: z.string(),
  author: z.string().catch(""),
  abstract: z.string().catch(""),
  read_count: count,
  wordNumber: count.catch(0),
  creationStatus: z.union([z.string(), z.number()]).transform(String).catch(""),
  currentPos: count,
  rankPosDiff: z.coerce.number().int().catch(0),
  lastChapterUpdateTime: count.catch(0),
  thumbUri: z.string().catch("")
});
const BoardResponseSchema = z.object({
  code: z.literal(0),
  data: z.object({
    book_list: z.array(RawBookSchema).min(1),
    rankVersion: z.coerce.number().int().positive()
  })
});

function formatError(message: string, cause?: unknown): RankSourceError {
  return new RankSourceError("format", message, { cause });
}

/** The JSON value that follows `"key":` inside a larger script. */
export function embeddedJson(html: string, key: string): unknown {
  const marker = html.indexOf(`"${key}":`);
  const start = marker < 0 ? -1 : html.indexOf("{", marker);
  if (start < 0) throw formatError(`番茄榜单页缺少 ${key}。`);
  let depth = 0;
  let quoted = false;
  for (let index = start; index < html.length; index += 1) {
    const character = html[index];
    if (quoted) {
      if (character === "\\") index += 1;
      else if (character === '"') quoted = false;
    } else if (character === '"') quoted = true;
    else if (character === "{") depth += 1;
    else if (character === "}" && --depth === 0)
      return JSON.parse(html.slice(start, index + 1)) as unknown;
  }
  throw formatError(`番茄榜单页的 ${key} 不完整。`);
}

/** The substitution font's file name; it changes whenever the mapping does. */
export function fanqieFontId(html: string): string | undefined {
  return /awesome-font\/c\/([\da-z]+)[^"')]*\.(?:woff2?|otf)/i.exec(html)?.[1];
}

export function createFanqieSource(fetch: RankFetch): RankPlatformSource {
  async function read(url: string): Promise<string> {
    let response: Response;
    let text: string;
    try {
      response = await fetch(url, {
        headers: HEADERS,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
      text = response.ok ? await response.text() : "";
    } catch (error) {
      throw new RankSourceError("network", "无法连接番茄。", { cause: error });
    }
    if (!response.ok)
      throw new RankSourceError("network", `番茄返回了 ${response.status}。`);
    if (text.length > MAX_RESPONSE_LENGTH) throw formatError("番茄返回过大。");
    return text;
  }

  async function fetchBoard(
    target: RankScanTarget,
    readable: boolean
  ): Promise<RankCategoryBoard> {
    const query = new URLSearchParams({
      app_id: "2503",
      rank_list_type: "3",
      offset: "0",
      limit: "100",
      category_id: target.categoryId,
      gender: target.board.startsWith("male") ? "1" : "0",
      rankMold: target.board.endsWith("_new") ? "1" : "2",
      rank_version: ""
    });
    const text = await read(`${ORIGIN}/api/rank/category/list?${query}`);
    try {
      const { data } = BoardResponseSchema.parse(JSON.parse(text));
      const decode = readable ? decodeFanqieText : () => "";
      return {
        categoryId: target.categoryId,
        categoryName: target.categoryName,
        publishedAt: data.rankVersion * 1000,
        books: data.book_list
          .map((raw): RankBook => {
            return RankBookSchema.parse({
              bookId: raw.bookId,
              title: decode(raw.bookName).trim(),
              author: decode(raw.author).trim(),
              intro: decode(raw.abstract).trim(),
              reads: raw.read_count,
              words: raw.wordNumber,
              finished: raw.creationStatus === "0",
              position: raw.currentPos,
              positionDelta: raw.rankPosDiff,
              updatedAt: raw.lastChapterUpdateTime * 1000,
              url: `${ORIGIN}/page/${raw.bookId}`,
              coverUrl: raw.thumbUri
            });
          })
          .sort((left, right) => left.position - right.position)
      };
    } catch (error) {
      throw formatError(`番茄「${target.categoryName}」榜单无法解析。`, error);
    }
  }

  /** Book pages spell the title in plain text, so they can judge the table. */
  async function tableStillFits(target: RankScanTarget): Promise<boolean> {
    const { books } = await fetchBoard(target, true);
    const matches = await Promise.all(
      books.slice(0, FONT_CHECK_SAMPLES).map(async ({ title, url }) => {
        const page = /<title[^>]*>([^<]*)/i.exec(await read(url))?.[1] ?? "";
        return (
          title !== "" &&
          !title.includes(UNREADABLE_CHARACTER) &&
          page.trim().startsWith(title)
        );
      })
    );
    return matches.every(Boolean);
  }

  return {
    id: "fanqie",
    async openScan(): Promise<RankScan> {
      const html = await read(`${ORIGIN}/rank/0_1_1139`);
      const parsed = DirectorySchema.safeParse(
        embeddedJson(html, "rankCategoryTypeList")
      );
      if (!parsed.success)
        throw formatError("番茄分类目录无法解析。", parsed.error);
      const targets = (["female", "male"] as const).flatMap((channel) =>
        (["new", "read"] as const).flatMap((kind) =>
          parsed.data[channel].map(({ id, name }): RankScanTarget => ({
            board: `${channel}_${kind}`,
            categoryId: id,
            categoryName: name
          }))
        )
      );
      const readable =
        fanqieFontId(html) === FANQIE_GLYPH_FONT ||
        (await tableStillFits(targets[0]!));
      return { targets, fetch: (target) => fetchBoard(target, readable) };
    }
  };
}
