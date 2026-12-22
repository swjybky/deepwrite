import {
  RANK_BOARDS,
  RANK_BOARD_IDS,
  type RankBookTarget,
  type RankPlatformId,
  type RankRefreshStatus
} from "@deepwrite/contracts";
import { setTimeout as delay } from "node:timers/promises";
import {
  RankSourceError,
  type RankCategoryBoard,
  type RankFetch,
  type RankPlatformSource,
  type RankScan,
  type RankScanTarget
} from "./platform";
import { RankRadarStore, boardKey } from "./store";
import { beijingDay } from "./trends";

const LANES = 4;
const LANE_GAP_MS = 250;
const ATTEMPTS = 2;
/** Boards change about every ten minutes; opening the page again waits. */
const AUTO_REFRESH_INTERVAL_MS = 10 * 60_000;
const COVER_TIMEOUT_MS = 15_000;
const COVER_MAX_BYTES = 3 * 1024 * 1024;

type RefreshScope = "all" | "missing";

interface PlatformState {
  status: RankRefreshStatus;
  /** Categories that failed in the last refresh, for a targeted retry. */
  failed: Set<string>;
  attemptedAt: number;
}

export interface RankRadarServiceOptions {
  /** Folder that holds one directory per platform. */
  root: string;
  sources: readonly RankPlatformSource[];
  fetch: RankFetch;
  log(event: string, details: Record<string, unknown>): void;
  now?: () => number;
  laneGapMs?: number;
}

export class RankRadarService {
  readonly store: RankRadarStore;
  private readonly states = new Map<RankPlatformId, PlatformState>();
  private readonly now: () => number;

  constructor(private readonly options: RankRadarServiceOptions) {
    this.store = new RankRadarStore(options.root);
    this.now = options.now ?? Date.now;
  }

  status(platform: RankPlatformId): RankRefreshStatus {
    return { ...this.state(platform).status };
  }

  /** The page was opened: bring the boards up to today if they are not. */
  async open(platform: RankPlatformId): Promise<RankRefreshStatus> {
    const due =
      this.now() - this.state(platform).attemptedAt >= AUTO_REFRESH_INTERVAL_MS;
    if (due && !(await this.hasToday(platform)))
      return this.refresh(platform, "missing");
    return this.status(platform);
  }

  /** Every board was scanned today; quitting mid-scan leaves some behind. */
  private async hasToday(platform: RankPlatformId): Promise<boolean> {
    const scanned = [...(await this.scannedToday(platform))];
    return RANK_BOARD_IDS.filter(
      (board) => RANK_BOARDS[board].platform === platform
    ).every((board) =>
      scanned.some((key) => key.startsWith(boardKey({ board, categoryId: "" })))
    );
  }

  /** Startup refresh, only for platforms whose page was used before. */
  async refreshUsedPlatforms(): Promise<void> {
    for (const { id } of this.options.sources)
      if (await this.store.hasData(id)) await this.open(id);
  }

  /** Where the boards are, once there are any; agents only read them. */
  async savedRoot(): Promise<string | undefined> {
    for (const { id } of this.options.sources)
      if (await this.store.hasData(id)) return this.options.root;
    return undefined;
  }

  /** Starts a refresh, or reports the one already running. */
  refresh(platform: RankPlatformId, scope: RefreshScope): RankRefreshStatus {
    const state = this.state(platform);
    if (!state.status.running) {
      state.attemptedAt = this.now();
      state.status = {
        running: true,
        done: 0,
        total: 0,
        failed: 0,
        failure: null
      };
      void this.scan(platform, scope, state)
        .catch((error: unknown) => {
          state.status.failure =
            error instanceof RankSourceError ? error.failure : "format";
          this.options.log("rank-radar.refresh-failed", { platform, error });
        })
        .finally(() => {
          state.status.running = false;
        });
    }
    return this.status(platform);
  }

  /** Covers use signed links the renderer may not load itself. */
  async cover(target: RankBookTarget): Promise<string | null> {
    const categories = await this.store.categories(target);
    const url = categories
      .find(({ categoryId }) => categoryId === target.categoryId)
      ?.books.find(({ bookId }) => bookId === target.bookId)?.coverUrl;
    if (!url?.startsWith("https://")) return null;
    try {
      const response = await this.options.fetch(url, {
        signal: AbortSignal.timeout(COVER_TIMEOUT_MS)
      });
      const type = response.headers.get("content-type")?.split(";")[0] ?? "";
      if (!response.ok || !/^image\/[\w.+-]+$/.test(type)) return null;
      const bytes = Buffer.from(await response.arrayBuffer());
      return bytes.length <= COVER_MAX_BYTES
        ? `data:${type};base64,${bytes.toString("base64")}`
        : null;
    } catch (error) {
      this.options.log("rank-radar.cover-failed", { error });
      return null;
    }
  }

  private async scan(
    platform: RankPlatformId,
    scope: RefreshScope,
    state: PlatformState
  ): Promise<void> {
    const source = this.options.sources.find(({ id }) => id === platform);
    if (!source) throw new Error(`Unknown rank platform ${platform}.`);
    const scan = await this.attempt(() => source.openScan());
    const scanned = await this.scannedToday(platform);
    const pending =
      scope === "all"
        ? scan.targets
        : scan.targets.filter(
            (target) =>
              !scanned.has(boardKey(target)) ||
              state.failed.has(boardKey(target))
          );
    state.status.total = pending.length;
    state.failed = new Set();
    // Board by board, so the first ones show while slower ones still load.
    for (const board of new Set(pending.map((target) => target.board))) {
      const targets = pending.filter((target) => target.board === board);
      const fetched = await this.fetchTargets(scan, targets, state);
      for (const target of targets)
        if (!fetched.has(target)) state.failed.add(boardKey(target));
      if (fetched.size) await this.store.save(platform, scan.targets, fetched);
    }
  }

  private async fetchTargets(
    scan: RankScan,
    pending: readonly RankScanTarget[],
    { status }: PlatformState
  ): Promise<Map<RankScanTarget, RankCategoryBoard>> {
    const fetched = new Map<RankScanTarget, RankCategoryBoard>();
    const queue = [...pending];
    const lane = async (): Promise<void> => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const target = next;
        try {
          fetched.set(target, await this.attempt(() => scan.fetch(target)));
        } catch (error) {
          status.failed += 1;
          status.failure =
            error instanceof RankSourceError ? error.failure : "format";
          this.options.log("rank-radar.category-failed", {
            target: boardKey(target),
            error
          });
        }
        status.done += 1;
        await delay(this.options.laneGapMs ?? LANE_GAP_MS);
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    return fetched;
  }

  private async attempt<T>(run: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await run();
      } catch (error) {
        if (attempt >= ATTEMPTS) throw error;
        await delay(this.options.laneGapMs ?? LANE_GAP_MS);
      }
    }
  }

  private scannedToday(platform: RankPlatformId): Promise<Set<string>> {
    return this.store.scannedOn(platform, beijingDay(this.now()));
  }

  private state(platform: RankPlatformId): PlatformState {
    let state = this.states.get(platform);
    if (!state) {
      state = {
        status: {
          running: false,
          done: 0,
          total: 0,
          failed: 0,
          failure: null
        },
        failed: new Set(),
        attemptedAt: Number.NEGATIVE_INFINITY
      };
      this.states.set(platform, state);
    }
    return state;
  }
}
