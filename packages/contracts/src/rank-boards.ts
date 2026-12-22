/** Each platform is one tab of 风向标; every board belongs to one platform. */
export const RANK_PLATFORM_IDS = ["fanqie", "qidian"] as const;
export type RankPlatformId = (typeof RANK_PLATFORM_IDS)[number];

/** What a board counts per book: readers, monthly tickets or collections. */
export type RankMetric = "reads" | "tickets" | "collects";

export interface RankBoardDefinition {
  platform: RankPlatformId;
  metric: RankMetric;
  /** Category heat and the entry threshold both look at this many top books. */
  headSize: number;
  /**
   * `week`: against the snapshot this computer saved about a week ago.
   * `month`: against last month's board from the platform. The count restarts
   * every month, so categories compare by their share of the whole board.
   */
  compares: "week" | "month";
}

const FANQIE = {
  platform: "fanqie",
  metric: "reads",
  headSize: 30,
  compares: "week"
} as const;

export const RANK_BOARDS = {
  female_new: FANQIE,
  female_read: FANQIE,
  male_new: FANQIE,
  male_read: FANQIE,
  monthly: {
    platform: "qidian",
    metric: "tickets",
    headSize: 20,
    compares: "month"
  },
  signed: {
    platform: "qidian",
    metric: "collects",
    headSize: 20,
    compares: "week"
  }
} as const satisfies Record<string, RankBoardDefinition>;

export type RankBoardId = keyof typeof RANK_BOARDS;
export const RANK_BOARD_IDS = Object.keys(RANK_BOARDS) as [
  RankBoardId,
  ...RankBoardId[]
];
