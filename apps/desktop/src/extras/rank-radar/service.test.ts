import type { RankBook } from "@deepwrite/contracts";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RankSourceError,
  type RankCategoryBoard,
  type RankPlatformSource,
  type RankScanTarget
} from "./platform";
import { RankRadarService } from "./service";

const DAY = 86_400_000;
const START = Date.parse("2026-12-01T04:00:00Z");
const target = { platform: "fanqie", board: "female_new" } as const;
const targets: RankScanTarget[] = [
  { board: "female_new", categoryId: "a", categoryName: "甲" },
  { board: "female_new", categoryId: "b", categoryName: "乙" },
  { board: "male_read", categoryId: "a", categoryName: "丙" }
];

let root: string;
let clock: number;
let reads: number;
let title: string;
let failing: Set<string>;
let directoryFailure: RankSourceError | undefined;
let fetched: string[];

function book(): RankBook {
  return {
    bookId: "1",
    title,
    author: title && "作者",
    intro: title && "简介",
    reads,
    words: 1,
    finished: false,
    position: 1,
    positionDelta: 0,
    updatedAt: 0,
    url: "",
    coverUrl: "https://img.test/1"
  };
}

const source: RankPlatformSource = {
  id: "fanqie",
  async openScan() {
    if (directoryFailure) throw directoryFailure;
    return {
      targets,
      async fetch({
        categoryId,
        categoryName,
        board
      }): Promise<RankCategoryBoard> {
        fetched.push(`${board}:${categoryId}`);
        if (failing.has(categoryId))
          throw new RankSourceError("network", "offline");
        return {
          categoryId,
          categoryName,
          publishedAt: clock,
          books: [book()]
        };
      }
    };
  }
};

function createService(fetch = vi.fn<() => Promise<Response>>()) {
  return new RankRadarService({
    root,
    sources: [source],
    fetch,
    log: () => undefined,
    now: () => clock,
    laneGapMs: 0
  });
}

async function settled(service: RankRadarService) {
  await vi.waitFor(() => expect(service.status("fanqie").running).toBe(false));
  return service.status("fanqie");
}

async function scanAll(service: RankRadarService) {
  service.refresh("fanqie", "all");
  return settled(service);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "rank-radar-"));
  clock = START;
  reads = 100;
  title = "书名";
  failing = new Set();
  directoryFailure = undefined;
  fetched = [];
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe("RankRadarService", () => {
  it("measures trends against the snapshot from a week ago", async () => {
    const service = createService();
    expect(await scanAll(service)).toEqual({
      running: false,
      done: 3,
      total: 3,
      failed: 0,
      failure: null
    });
    expect(await service.store.board(target)).toMatchObject({
      baselineDays: null,
      categories: [{ heat: 100, heatChange: null }, {}]
    });

    clock = START + 6 * DAY;
    reads = 150;
    await scanAll(service);
    expect(await service.store.board(target)).toMatchObject({
      updatedAt: clock,
      baselineDays: 6,
      categories: [{ heat: 150, heatChange: 0.5 }, {}]
    });
    expect(
      await service.store.books({ ...target, categoryId: "a" })
    ).toMatchObject([{ readsChange: 50, isNew: false }]);
  });

  it("keeps old boards for failed categories and retries only those", async () => {
    const service = createService();
    await scanAll(service);
    clock = START + 7 * DAY;
    reads = 300;
    failing = new Set(["b"]);
    fetched = [];
    expect(await scanAll(service)).toMatchObject({
      failed: 1,
      failure: "network"
    });
    const board = await service.store.board(target);
    expect(
      board.categories.map(({ heat, heatChange }) => [heat, heatChange])
    ).toEqual([
      [300, 2],
      // Last week's board has no comparable time span.
      [100, null]
    ]);

    failing = new Set();
    fetched = [];
    service.refresh("fanqie", "missing");
    expect(await settled(service)).toMatchObject({ total: 1, failed: 0 });
    expect(fetched).toEqual(["female_new:b"]);
  });

  it("replaces the snapshot when scanning twice on one day", async () => {
    const service = createService();
    await scanAll(service);
    clock = START + 3_600_000;
    reads = 200;
    await scanAll(service);
    expect(await readdir(join(root, "fanqie", "daily"))).toEqual([
      "2026-12-01.json"
    ]);
    clock = START + 7 * DAY;
    reads = 300;
    await scanAll(service);
    expect((await service.store.board(target)).categories[0]?.heatChange).toBe(
      0.5
    );
  });

  it("drops snapshots older than thirty days", async () => {
    const service = createService();
    for (const day of [0, 1, 30]) {
      clock = START + day * DAY;
      await scanAll(service);
    }
    expect(await readdir(join(root, "fanqie", "daily"))).toEqual([
      "2026-12-02.json",
      "2026-12-31.json"
    ]);
  });

  it("reuses known titles while new ones are unreadable", async () => {
    const service = createService();
    await scanAll(service);
    title = "";
    reads = 500;
    await scanAll(service);
    expect(
      await service.store.books({ ...target, categoryId: "a" })
    ).toMatchObject([{ title: "书名", intro: "简介", reads: 500 }]);
    expect((await service.store.board(target)).hasUnreadableTitles).toBe(false);
  });

  it("scans on open once a day and backs off after a failure", async () => {
    const service = createService();
    directoryFailure = new RankSourceError("network", "offline");
    expect((await service.open("fanqie")).running).toBe(true);
    expect(await settled(service)).toMatchObject({
      total: 0,
      failure: "network"
    });
    expect((await service.open("fanqie")).running).toBe(false);

    directoryFailure = undefined;
    clock += 11 * 60_000;
    expect((await service.open("fanqie")).running).toBe(true);
    await settled(service);
    clock += 11 * 60_000;
    expect((await service.open("fanqie")).running).toBe(false);
    clock += DAY;
    expect((await service.open("fanqie")).running).toBe(true);
    await settled(service);
  });

  it("sends nothing at startup until the page has been used", async () => {
    await createService().refreshUsedPlatforms();
    expect(fetched).toEqual([]);
    expect(await createService().savedRoot()).toBeUndefined();

    await scanAll(createService());
    clock += DAY;
    fetched = [];
    const restarted = createService();
    await restarted.refreshUsedPlatforms();
    await settled(restarted);
    expect(fetched).toHaveLength(3);
    expect(await restarted.savedRoot()).toBe(root);
  });

  it("treats a damaged board file as missing", async () => {
    const service = createService();
    await scanAll(service);
    await writeFile(join(root, "fanqie", "boards", "female_new.json"), "{");
    expect((await service.store.board(target)).categories).toEqual([]);
    await scanAll(service);
    expect((await service.store.board(target)).categories).toHaveLength(2);
  });

  it("returns covers as data URLs and nothing for other responses", async () => {
    const fetch = vi.fn(
      async () =>
        new Response("png", {
          headers: { "content-type": "image/png" }
        })
    );
    const service = createService(fetch);
    await scanAll(service);
    const cover = { ...target, categoryId: "a", bookId: "1" };
    expect(await service.cover(cover)).toBe("data:image/png;base64,cG5n");
    fetch.mockResolvedValueOnce(new Response("expired", { status: 403 }));
    expect(await service.cover(cover)).toBeNull();
    expect(await service.cover({ ...cover, bookId: "2" })).toBeNull();
  });
});
