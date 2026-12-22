import {
  RANK_BOARDS,
  RANK_BOARD_IDS,
  RankBoardIdSchema,
  RankBookSchema,
  type RankBoardId,
  type RankBoardTarget,
  type RankBoardView,
  type RankPlatformId,
  type RankRadarReader
} from "@deepwrite/contracts";
import {
  readJsonIfExists,
  removePath,
  writeFileAtomic
} from "@deepwrite/shared/node";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type {
  RankCategoryBoard,
  RankScanTarget,
  RankSnapshotBooks
} from "./platform";
import {
  baselineCandidates,
  beijingDay,
  bookRows,
  daysBetween,
  summarizeCategories
} from "./trends";

const RETAINED_DAYS = 30;
const SNAPSHOT_NAME = /^(\d{4}-\d{2}-\d{2})\.json$/;

const SnapshotBooksSchema = z.array(z.tuple([z.string(), z.number()]));
const BoardFileSchema = z.object({
  version: z.literal(1),
  categories: z.array(
    z.object({
      categoryId: z.string(),
      categoryName: z.string(),
      publishedAt: z.number().int().positive(),
      books: z.array(RankBookSchema),
      previous: SnapshotBooksSchema.optional()
    })
  )
});
const SnapshotFileSchema = z.object({
  version: z.literal(1),
  entries: z.array(
    z.object({
      board: RankBoardIdSchema,
      categoryId: z.string(),
      books: SnapshotBooksSchema
    })
  )
});
type SnapshotEntry = z.infer<typeof SnapshotFileSchema>["entries"][number];

/** Boards are a rebuildable cache: an unreadable file counts as missing. */
async function readCached<T>(
  path: string,
  schema: z.ZodType<T>
): Promise<T | undefined> {
  const content = await readJsonIfExists(path).catch((error: unknown) => {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  });
  return schema.safeParse(content).data;
}

/** Compact on purpose: indentation would multiply these files' size. */
function writeCached(path: string, value: unknown): Promise<void> {
  return writeFileAtomic(path, JSON.stringify(value));
}

/** Identifies one category board across a platform. */
export function boardKey(target: {
  board: RankBoardId;
  categoryId: string;
}): string {
  return `${target.board}:${target.categoryId}`;
}

function newestTime(categories: readonly RankCategoryBoard[]): number | null {
  return categories.length
    ? Math.max(...categories.map(({ publishedAt }) => publishedAt))
    : null;
}

/** Files under `<root>/<platform>/`: the newest boards and daily snapshots. */
export class RankRadarStore implements RankRadarReader {
  constructor(private readonly root: string) {}

  async board(target: RankBoardTarget): Promise<RankBoardView> {
    const categories = await this.categories(target);
    const compared = await this.compared(target, categories);
    return {
      ...target,
      updatedAt: newestTime(categories),
      baselineDays: compared.days,
      hasUnreadableTitles: categories.some(({ books }) =>
        books.some(({ title }) => title === "" || title.includes("□"))
      ),
      categories: summarizeCategories(
        categories,
        compared.booksFor,
        RANK_BOARDS[target.board]
      )
    };
  }

  async books(target: RankBoardTarget & { categoryId: string }) {
    const categories = await this.categories(target);
    const category = categories.find(
      ({ categoryId }) => categoryId === target.categoryId
    );
    if (!category) return [];
    const compared = await this.compared(target, categories);
    return bookRows(category.books, compared.booksFor(category));
  }

  async categories({
    platform,
    board
  }: RankBoardTarget): Promise<RankCategoryBoard[]> {
    const file = await readCached(
      this.boardPath(platform, board),
      BoardFileSchema
    );
    return file?.categories ?? [];
  }

  /**
   * Saves the boards something was fetched for. Their other categories keep
   * the previous data, categories the platform dropped disappear, and a second
   * scan on the same day replaces that day's snapshot.
   */
  async save(
    platform: RankPlatformId,
    targets: readonly RankScanTarget[],
    fetched: ReadonlyMap<RankScanTarget, RankCategoryBoard>
  ): Promise<void> {
    const snapshots = new Map<string, SnapshotEntry[]>();
    for (const board of RANK_BOARD_IDS) {
      const listed = targets.filter((target) => target.board === board);
      if (!listed.some((target) => fetched.has(target))) continue;
      const previous = new Map(
        (await this.categories({ platform, board })).map((category) => [
          category.categoryId,
          category
        ])
      );
      const names = new Map(
        [...previous.values()].flatMap(({ books }) =>
          books.map((book) => [book.bookId, book] as const)
        )
      );
      const categories = listed.flatMap((target) => {
        const saved = previous.get(target.categoryId);
        const current = fetched.get(target);
        if (!current) return saved ? [saved] : [];
        const day = beijingDay(current.publishedAt);
        const entries = snapshots.get(day) ?? [];
        entries.push({
          board,
          categoryId: current.categoryId,
          books: current.books.map(({ bookId, score }) => [bookId, score])
        });
        snapshots.set(day, entries);
        return [
          {
            ...current,
            books: current.books.map((book) => {
              const known = book.title ? undefined : names.get(book.bookId);
              return known
                ? {
                    ...book,
                    title: known.title,
                    author: known.author,
                    intro: known.intro
                  }
                : book;
            })
          }
        ];
      });
      if (categories.length)
        await writeCached(this.boardPath(platform, board), {
          version: 1,
          categories
        });
    }
    for (const [day, entries] of snapshots) {
      const replaced = new Set(entries.map(boardKey));
      await writeCached(this.snapshotPath(platform, day), {
        version: 1,
        entries: [
          ...(await this.snapshot(platform, day)).filter(
            (entry) => !replaced.has(boardKey(entry))
          ),
          ...entries
        ]
      });
    }
    await this.prune(platform);
  }

  /** Keys of the categories already scanned on that day. */
  async scannedOn(platform: RankPlatformId, day: string): Promise<Set<string>> {
    return new Set((await this.snapshot(platform, day)).map(boardKey));
  }

  async hasData(platform: RankPlatformId): Promise<boolean> {
    return (await this.snapshotDays(platform)).length > 0;
  }

  /** What a board's changes are measured against, as its definition says. */
  private async compared(
    { platform, board }: RankBoardTarget,
    categories: readonly RankCategoryBoard[]
  ): Promise<{
    days: number | null;
    booksFor(category: RankCategoryBoard): RankSnapshotBooks | undefined;
  }> {
    if (RANK_BOARDS[board].compares === "month")
      return { days: null, booksFor: ({ previous }) => previous };
    const updatedAt = newestTime(categories);
    if (updatedAt !== null) {
      const today = beijingDay(updatedAt);
      for (const day of baselineCandidates(
        await this.snapshotDays(platform),
        today
      )) {
        const books = new Map(
          (await this.snapshot(platform, day))
            .filter((entry) => entry.board === board)
            .map((entry) => [entry.categoryId, entry.books])
        );
        if (books.size)
          return {
            days: daysBetween(day, today),
            // A category left over from an earlier day has another time span.
            booksFor: (category) =>
              beijingDay(category.publishedAt) === today
                ? books.get(category.categoryId)
                : undefined
          };
      }
    }
    return { days: null, booksFor: () => undefined };
  }

  private async snapshot(
    platform: RankPlatformId,
    day: string
  ): Promise<SnapshotEntry[]> {
    const file = await readCached(
      this.snapshotPath(platform, day),
      SnapshotFileSchema
    );
    return file?.entries ?? [];
  }

  private async snapshotDays(platform: RankPlatformId): Promise<string[]> {
    const names = await readdir(join(this.root, platform, "daily")).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      }
    );
    return names.flatMap((name) => SNAPSHOT_NAME.exec(name)?.[1] ?? []).sort();
  }

  private async prune(platform: RankPlatformId): Promise<void> {
    const days = await this.snapshotDays(platform);
    const newest = days.at(-1);
    if (!newest) return;
    await Promise.all(
      days
        .filter((day) => daysBetween(day, newest) >= RETAINED_DAYS)
        .map((day) => removePath(this.snapshotPath(platform, day)))
    );
  }

  private boardPath(platform: RankPlatformId, board: RankBoardId): string {
    return join(this.root, platform, "boards", `${board}.json`);
  }

  private snapshotPath(platform: RankPlatformId, day: string): string {
    return join(this.root, platform, "daily", `${day}.json`);
  }
}
