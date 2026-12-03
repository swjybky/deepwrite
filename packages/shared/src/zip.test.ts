import { describe, expect, it } from "vitest";
import {
  crc32,
  createStoredZip,
  createZip,
  createZipAsync,
  decodeZipEntryName,
  openZipBuffer,
  readZip,
  readZipAsync
} from "./zip";

describe("shared zip module", () => {
  it("round-trips utf8 files synchronously and asynchronously", async () => {
    const entries = [
      {
        name: "items/book/a/deepwrite.json",
        data: Buffer.from('{"title":"测试"}', "utf8")
      },
      {
        name: "items/book/a/docs/body.md",
        data: Buffer.from("# 正文\n", "utf8")
      }
    ];
    const syncZip = createZip(entries);
    const asyncZip = await createZipAsync(entries);

    const syncFiles = readZip(syncZip);
    const asyncFiles = await readZipAsync(asyncZip);
    expect(syncFiles.get("items/book/a/deepwrite.json")?.toString("utf8")).toBe(
      '{"title":"测试"}'
    );
    expect(asyncFiles.get("items/book/a/docs/body.md")?.toString("utf8")).toBe(
      "# 正文\n"
    );
  });

  it("supports stored entries, empty archives when allowed, and CRC32 checks", () => {
    const stored = createStoredZip([
      { name: "mimetype", data: Buffer.from("application/epub+zip", "utf8") }
    ]);
    expect(readZip(stored).get("mimetype")?.toString("utf8")).toBe(
      "application/epub+zip"
    );
    expect(crc32(Buffer.from("123456789", "utf8"))).toBe(0xcbf43926);

    const empty = createZip([], { allowEmpty: true });
    expect(readZip(empty).size).toBe(0);
    expect(() => createZip([])).toThrow("outside the supported range");
  });

  it("falls back to gb18030 when UTF-8 flag is unset on non-UTF-8 names", () => {
    // GBK bytes for "测试.txt"
    const gbkBytes = Buffer.from([
      0xb2, 0xe2, 0xca, 0xd4, 0x2e, 0x74, 0x78, 0x74
    ]);
    expect(decodeZipEntryName(gbkBytes, 0)).toBe("测试.txt");
    expect(decodeZipEntryName(Buffer.from("测试.txt", "utf8"), 0x0800)).toBe(
      "测试.txt"
    );
  });

  it("rejects path traversal entries in openZipBuffer", () => {
    const evil = createZip([
      { name: "../escape.txt", data: Buffer.from("nope", "utf8") }
    ]);
    expect(() => openZipBuffer(evil, { archiveLabel: "压缩包" })).toThrow(
      "不安全的文件路径"
    );
  });
});
