import type {
  RankBoardId,
  RankBook,
  RankPlatformId,
  RankRefreshFailure
} from "@deepwrite/contracts";

/** Book id and score, in board order. */
export type RankSnapshotBooks = [bookId: string, score: number][];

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
  /** Last month's top books, for boards that compare months. */
  previous?: RankSnapshotBooks | undefined;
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
  /** The site's answer, when it gave one. */
  readonly status: number | undefined;
  /** The diagnostics log keeps codes only, never messages. */
  readonly code: string;

  constructor(
    readonly failure: RankRefreshFailure,
    message: string,
    options?: ErrorOptions & { status?: number }
  ) {
    super(message, options);
    this.name = "RankSourceError";
    this.status = options?.status;
    this.code = `RANK_${failure.toUpperCase()}${this.status ? `_${this.status}` : ""}`;
  }
}
