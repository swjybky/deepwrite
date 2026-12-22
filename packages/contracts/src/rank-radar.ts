import { z } from "zod";

/** Each platform is one tab of 风向标; boards belong to a platform. */
export const RANK_PLATFORM_IDS = ["fanqie"] as const;
export type RankPlatformId = (typeof RANK_PLATFORM_IDS)[number];

export const RANK_BOARD_IDS = [
  "female_new",
  "female_read",
  "male_new",
  "male_read"
] as const;
export type RankBoardId = (typeof RANK_BOARD_IDS)[number];

/** Category heat and the entry threshold both look at this many top books. */
export const RANK_HEAD_SIZE = 30;

export const RankPlatformIdSchema = z.enum(RANK_PLATFORM_IDS);
export const RankBoardIdSchema = z.enum(RANK_BOARD_IDS);

export const RankBookSchema = z.object({
  bookId: z.string().min(1).max(64),
  /** Empty when the platform's substituted characters could not be decoded. */
  title: z.string(),
  author: z.string(),
  intro: z.string(),
  reads: z.number().int().nonnegative(),
  words: z.number().int().nonnegative(),
  finished: z.boolean(),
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
  /** Null without a comparable earlier snapshot, and for new entries. */
  readsChange: number | null;
  /** Absent from this category's board in the earlier snapshot. */
  isNew: boolean;
}

export interface RankCategorySummary {
  categoryId: string;
  categoryName: string;
  bookCount: number;
  /** Total readers of the top books. */
  heat: number;
  /** Relative change of `heat`; null without a comparable snapshot. */
  heatChange: number | null;
  /** Readers of the last top book; null when the board is shorter. */
  entryReads: number | null;
}

export interface RankBoardView {
  platform: RankPlatformId;
  board: RankBoardId;
  /** Unix milliseconds of the platform's newest board; null before a scan. */
  updatedAt: number | null;
  /** Actual age in days of the snapshot changes are measured against. */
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
