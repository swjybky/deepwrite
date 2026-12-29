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
      await wait(60);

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
});
