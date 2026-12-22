import { z } from "zod";
import {
  RANK_BOARD_IDS,
  RANK_PLATFORM_IDS,
  type RankBoardId,
  type RankPlatformId
} from "./rank-boards";

export const RankPlatformIdSchema = z.enum(RANK_PLATFORM_IDS);
export const RankBoardIdSchema = z.enum(RANK_BOARD_IDS);

export const RankBookSchema = z.object({
  bookId: z.string().min(1).max(64),
  /** Empty when the platform's substituted characters could not be decoded. */
  title: z.string(),
  author: z.string(),
  intro: z.string(),
  /** The board's metric for this book. */
  score: z.number().int().nonnegative(),
  words: z.number().int().nonnegative(),
  /** Null when the platform's board does not tell. */
  finished: z.boolean().nullable(),
  position: z.number().int().positive(),
  /** Places gained since the platform's previous board; negative when falling. */
  positionDelta: z.number().int(),
  /** Unix milliseconds; 0 when unknown. */
  updatedAt: z.number().int().nonnegative(),
  url: z.string(),
  coverUrl: z.string()
});
export type RankBook = z.infer<typeof RankBookSchema>;

export interface RankBookRow extends RankBook {
  /** Score on the compared board; null without one, and for new entries. */
  previousScore: number | null;
  /** Absent from this category's compared board. */
  isNew: boolean;
}

export interface RankCategorySummary {
  categoryId: string;
  categoryName: string;
  bookCount: number;
  /** Total score of the top books. */
  heat: number;
  /** Part of all categories' heat, from 0 to 1. */
  heatShare: number;
  /**
   * Null without a comparable board. Weekly boards: relative change of `heat`.
   * Monthly boards: how much `heatShare` moved.
   */
  heatChange: number | null;
  /** Score of the last top book; null when the board is shorter. */
  entryScore: number | null;
}

export interface RankBoardView {
  platform: RankPlatformId;
  board: RankBoardId;
  /** Unix milliseconds of the platform's newest board; null before a scan. */
  updatedAt: number | null;
  /** Age in days of the compared snapshot; null for monthly boards too. */
  baselineDays: number | null;
  /** Some titles could not be decoded. */
  hasUnreadableTitles: boolean;
  categories: RankCategorySummary[];
}

/** `network`: the platform is unreachable. `format`: its page changed. */
export type RankRefreshFailure = "network" | "format";

export interface RankRefreshStatus {
  running: boolean;
  done: number;
  total: number;
  /** Categories that kept their previous data in the last refresh. */
  failed: number;
  failure: RankRefreshFailure | null;
}

const RankBoardTargetSchema = z.object({
  platform: RankPlatformIdSchema,
  board: RankBoardIdSchema
});
export type RankBoardTarget = z.infer<typeof RankBoardTargetSchema>;

const RankCategoryTargetSchema = RankBoardTargetSchema.extend({
  categoryId: z.string().min(1).max(64)
});
export type RankCategoryTarget = z.infer<typeof RankCategoryTargetSchema>;

const RankBookTargetSchema = RankCategoryTargetSchema.extend({
  bookId: z.string().min(1).max(64)
});
export type RankBookTarget = z.infer<typeof RankBookTargetSchema>;

export const RankRadarIpcRequestSchema = z.discriminatedUnion("operation", [
  /** Reports progress; `open` also refreshes when today's boards are missing. */
  z.object({
    operation: z.enum(["open", "status"]),
    platform: RankPlatformIdSchema
  }),
  z.object({
    operation: z.literal("refresh"),
    platform: RankPlatformIdSchema,
    /** `missing` only requests categories without today's board. */
    scope: z.enum(["all", "missing"])
  }),
  z.object({
    operation: z.literal("board"),
    target: RankBoardTargetSchema
  }),
  z.object({
    operation: z.literal("books"),
    target: RankCategoryTargetSchema
  }),
  z.object({
    operation: z.literal("cover"),
    target: RankBookTargetSchema
  })
]);
export type RankRadarIpcRequest = z.infer<typeof RankRadarIpcRequestSchema>;

export interface RankRadarApi {
  open(platform: RankPlatformId): Promise<RankRefreshStatus>;
  status(platform: RankPlatformId): Promise<RankRefreshStatus>;
  refresh(
    platform: RankPlatformId,
    scope: "all" | "missing"
  ): Promise<RankRefreshStatus>;
  board(target: RankBoardTarget): Promise<RankBoardView>;
  books(target: RankCategoryTarget): Promise<RankBookRow[]>;
  /** A `data:` URL, or null when the platform no longer serves the cover. */
  cover(target: RankBookTarget): Promise<string | null>;
}

/** Read-only view of the locally saved boards, shared by the page and agents. */
export interface RankRadarReader {
  board(target: RankBoardTarget): Promise<RankBoardView>;
  books(target: RankCategoryTarget): Promise<RankBookRow[]>;
}
