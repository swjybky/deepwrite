import { describe, expect, it } from "vitest";
import { createFanqieSource, embeddedJson } from "./client";
import { FANQIE_GLYPH_FONT, decodeFanqieText } from "./glyph-table";

// U+E3E9 在, U+E521 我, U+E4F3 的; U+E3F6 is not defined by the font.
const ENCODED_TITLE = "\ue521\ue4f3测试书";

function directory(font = FANQIE_GLYPH_FONT): string {
  const list = JSON.stringify({
    male: [{ id: "27", name: "男频甲" }],
    female: [{ id: "1139", name: '女频"甲}' }]
  });
  return `<style>src:url(https://x.test/obj/awesome-font/c/${font}-500.woff2)</style>
<script>window.__INITIAL_STATE__={"rank":{"rankCategoryTypeList":${list},"next":{}}}</script>`;
}

function rawBook(overrides: Record<string, unknown> = {}) {
  return {
    bookId: "9001",
    bookName: ENCODED_TITLE,
    author: "\ue3e9路上",
    abstract: "简介\n第二行",
    read_count: "12345",
    wordNumber: "80000",
    creationStatus: "1",
    currentPos: 1,
    rankPosDiff: -2,
    lastChapterUpdateTime: "1797868240",
    thumbUri: "https://img.test/cover.image?x-expires=1",
    ...overrides
  };
}

function source(options: {
  html?: string;
  books?: unknown[];
  pageTitle?: string;
  status?: number;
}) {
  const requested: string[] = [];
  const fetch = async (url: string): Promise<Response> => {
    requested.push(url);
    if (options.status) return new Response("", { status: options.status });
    if (url.includes("/api/rank/category/list"))
      return Response.json({
        code: 0,
        data: {
          rankVersion: 1797913800,
          book_list: options.books ?? [rawBook()]
        }
      });
    if (url.includes("/page/"))
      return new Response(`<title>${options.pageTitle ?? ""}</title>`);
    return new Response(options.html ?? directory());
  };
  return { requested, source: createFanqieSource(fetch) };
}

describe("Fanqie ranking source", () => {
  it("decodes substituted characters and marks undefined ones", () => {
    expect(decodeFanqieText("\ue521\ue3e9这里")).toBe("我在这里");
    expect(decodeFanqieText("a\ue3f6b\uf000")).toBe("a□b□");
  });

  it("finds embedded JSON despite braces and quotes inside strings", () => {
    expect(embeddedJson('x={"list":{"a":"}\\"{","b":{}}};', "list")).toEqual({
      a: '}"{',
      b: {}
    });
    expect(() => embeddedJson("<html></html>", "list")).toThrow("缺少 list");
  });

  it("lists four boards from the category directory and normalizes books", async () => {
    const { source: fanqie, requested } = source({
      books: [
        rawBook({ bookId: "9002", currentPos: 2, creationStatus: "0" }),
        rawBook()
      ]
    });
    const scan = await fanqie.openScan();
    expect(scan.targets).toEqual([
      { board: "female_new", categoryId: "1139", categoryName: '女频"甲}' },
      { board: "female_read", categoryId: "1139", categoryName: '女频"甲}' },
      { board: "male_new", categoryId: "27", categoryName: "男频甲" },
      { board: "male_read", categoryId: "27", categoryName: "男频甲" }
    ]);
    expect(requested).toHaveLength(1);

    const board = await scan.fetch(scan.targets[3]!);
    const query = new URL(requested[1]!).searchParams;
    expect([
      query.get("category_id"),
      query.get("gender"),
      query.get("rankMold")
    ]).toEqual(["27", "1", "2"]);
    expect(board.publishedAt).toBe(1797913800000);
    expect(board.books.map(({ bookId }) => bookId)).toEqual(["9001", "9002"]);
    expect(board.books[0]).toEqual({
      bookId: "9001",
      title: "我的测试书",
      author: "在路上",
      intro: "简介\n第二行",
      reads: 12345,
      words: 80000,
      finished: false,
      position: 1,
      positionDelta: -2,
      updatedAt: 1797868240000,
      url: "https://fanqienovel.com/page/9001",
      coverUrl: "https://img.test/cover.image?x-expires=1"
    });
    expect(board.books[1]?.finished).toBe(true);
  });

  it("keeps decoding after a font change only when book pages agree", async () => {
    const matching = source({
      html: directory("newfont"),
      pageTitle: "我的测试书完整版在线免费阅读"
    });
    const scan = await matching.source.openScan();
    expect((await scan.fetch(scan.targets[0]!)).books[0]?.title).toBe(
      "我的测试书"
    );

    const changed = source({
      html: directory("newfont"),
      pageTitle: "另一本书完整版在线免费阅读"
    });
    const unreadable = await changed.source.openScan();
    expect(
      (await unreadable.fetch(unreadable.targets[0]!)).books[0]
    ).toMatchObject({ title: "", author: "", intro: "", reads: 12345 });
  });

  it("tells an unreachable site from a changed page", async () => {
    await expect(
      source({ status: 503 }).source.openScan()
    ).rejects.toMatchObject({ failure: "network" });
    await expect(
      source({ html: "<html></html>" }).source.openScan()
    ).rejects.toMatchObject({ failure: "format" });
    const empty = await source({ books: [] }).source.openScan();
    await expect(empty.fetch(empty.targets[0]!)).rejects.toMatchObject({
      failure: "format"
    });
  });
});
