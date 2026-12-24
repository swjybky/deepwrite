import { mkdir, readFile, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DeviceSyncFolderCache } from "./device-sync-files";
import { makeTemporaryRoot } from "./folder-catalog-store.test-support";

const LONG_AGO = new Date("2026-01-01T00:00:00.000Z");

describe("作品目录的扫描缓存", () => {
  let root: string;
  async function write(path: string, content: string, at = LONG_AGO) {
    await writeFile(join(root, path), content);
    await utimes(join(root, path), at, at);
  }
  beforeEach(async () => {
    root = await makeTemporaryRoot("deepwrite-sync-cache-");
    await mkdir(join(root, "drafts"));
    await write("deepwrite.json", "{}");
    await write("drafts/one.md", "正文一");
  });

  it("没有改动时不重新处理，改、加、删文件都会重新处理", async () => {
    const cache = new DeviceSyncFolderCache<Record<string, string>>();
    const make = vi.fn((files: Record<string, string>) => files);
    const first = await cache.read(root, make);
    expect(await cache.read(root, make)).toBe(first);
    expect(make).toHaveBeenCalledTimes(1);

    await write("drafts/two.md", "正文二");
    expect(await cache.read(root, make)).toHaveProperty(
      "drafts/two.md",
      "正文二"
    );
    // Same length and same modification time as before.
    await write("drafts/one.md", "正文壹");
    expect(await cache.read(root, make)).toHaveProperty(
      "drafts/one.md",
      "正文壹"
    );
    expect(make).toHaveBeenCalledTimes(3);
    expect(await readFile(join(root, "drafts/one.md"), "utf8")).toBe("正文壹");
  });

  it("刚写过的作品不缓存，目录不再登记后忘记它", async () => {
    const cache = new DeviceSyncFolderCache<number>();
    const make = vi.fn(() => 1);
    await write("drafts/one.md", "正文一", new Date());
    await cache.read(root, make);
    await cache.read(root, make);
    expect(make).toHaveBeenCalledTimes(2);

    await write("drafts/one.md", "正文一");
    await cache.read(root, make);
    await cache.read(root, make);
    expect(make).toHaveBeenCalledTimes(3);
    cache.keepOnly([]);
    await cache.read(root, make);
    expect(make).toHaveBeenCalledTimes(4);
  });
});
