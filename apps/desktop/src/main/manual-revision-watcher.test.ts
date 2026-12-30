import type { FSWatcher, Stats } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createManualRevisionWatcher } from "./manual-revision-watcher";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("createManualRevisionWatcher", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "dw-mr-watch-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("notifies when manual-revisions files change on disk and ignores temp files", async () => {
    const revDir = join(root, "manual-revisions");
    await mkdir(revDir, { recursive: true });
    const onChanged = vi.fn();
    const watcher = createManualRevisionWatcher({
      resolveProjectDir: async () => root,
      onChanged
    });
    try {
      watcher.watchBook("short", "book-watch");
      // macOS can deliver the fixture directory's creation after watch() starts.
      await wait(350);
      onChanged.mockClear();

      await writeFile(join(revDir, ".tmp-ignore.tmp"), "tmp", "utf8");
      await wait(300);
      expect(onChanged).not.toHaveBeenCalled();

      await writeFile(
        join(revDir, "distilled-experience.md"),
        "# 经验更新",
        "utf8"
      );
      await wait(350);
      expect(onChanged).toHaveBeenCalledWith("book-watch");
    } finally {
      watcher.closeAll();
    }
  });

  it("deduplicates concurrent revisions watcher mounts and leaves zero open handles on LRU eviction and closeAll", async () => {
    let openHandles = 0;
    const listeners = new Map<
      string,
      Array<(eventType: string, filename: string | null) => void>
    >();
    const pendingStats: Array<{ path: string; resolve: (s: Stats) => void }> =
      [];

    const fakeWatch = ((
      path: string,
      listener: (eventType: string, filename: string | null) => void
    ) => {
      openHandles += 1;
      let closed = false;
      const list = listeners.get(path) ?? [];
      list.push(listener);
      listeners.set(path, list);
      return {
        on: vi.fn(),
        close: vi.fn(() => {
          if (!closed) {
            closed = true;
            openHandles -= 1;
          }
        })
      } as unknown as FSWatcher;
    }) as unknown as typeof import("node:fs").watch;

    const fakeStat = ((path: string) =>
      new Promise<Stats>((resolve) => {
        pendingStats.push({
          path,
          resolve
        });
      })) as unknown as typeof import("node:fs/promises").stat;

    const dirStats = { isDirectory: () => true } as unknown as Stats;

    const watcher = createManualRevisionWatcher({
      resolveProjectDir: async (_ws, bookId) => `/fake/${bookId}`,
      onChanged: vi.fn(),
      fs: { watch: fakeWatch, stat: fakeStat }
    });

    // Start watching book-0 and trigger multiple concurrent attachRevisionsWatcher attempts
    // while the first stat() is still in flight.
    watcher.watchBook("short", "book-0");
    await Promise.resolve();
    await Promise.resolve();
    // Repeated watchBook + root watcher event during pending stat()
    watcher.watchBook("short", "book-0");
    listeners.get("/fake/book-0")?.[0]?.("rename", "manual-revisions");
    await Promise.resolve();

    // Only one in-flight stat should be pending for book-0
    expect(pendingStats.filter((s) => s.path.includes("book-0"))).toHaveLength(
      1
    );
    pendingStats.shift()!.resolve(dirStats);
    await wait(0);
    // 1 rootWatcher + 1 revisionsWatcher for book-0
    expect(openHandles).toBe(2);

    // Watch 9 more books to exceed LRU cap (MAX_WATCHED_BOOKS = 8) while some stats are in flight
    for (let i = 1; i <= 9; i += 1) {
      watcher.watchBook("short", `book-${i}`);
    }
    await wait(0);
    // Resolve all pending stats (including evicted books!)
    while (pendingStats.length > 0) {
      pendingStats.shift()!.resolve(dirStats);
    }
    await wait(0);
    // At most 8 books * 2 watchers = 16 open handles
    expect(openHandles).toBe(16);

    // Trigger closeAll while another book's stat is pending
    watcher.watchBook("short", "book-late");
    await wait(0);
    watcher.closeAll();
    while (pendingStats.length > 0) {
      pendingStats.shift()!.resolve(dirStats);
    }
    await wait(0);
    expect(openHandles).toBe(0);
  });
});
