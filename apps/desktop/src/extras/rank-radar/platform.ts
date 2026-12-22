import type {
  RankBoardId,
  RankBook,
  RankPlatformId,
  RankRefreshFailure
} from "@deepwrite/contracts";

export interface RankScanTarget {
  board: RankBoardId;
  categoryId: string;
  categoryName: string;
}

export interface RankCategoryBoard {
  categoryId: string;
  categoryName: string;
  /** Unix milliseconds of the platform's board. */
  publishedAt: number;
  books: RankBook[];
}

export interface RankScan {
  targets: RankScanTarget[];
  fetch(target: RankScanTarget): Promise<RankCategoryBoard>;
}

/** One public ranking site. Adding a platform means adding a source. */
export interface RankPlatformSource {
  id: RankPlatformId;
  /** Reads the current category list; the scan then loads board by board. */
  openScan(): Promise<RankScan>;
}

export type RankFetch = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

export class RankSourceError extends Error {
  constructor(
    readonly failure: RankRefreshFailure,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "RankSourceError";
  }
}
