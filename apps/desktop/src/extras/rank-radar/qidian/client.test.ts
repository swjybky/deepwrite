import { describe, expect, it } from "vitest";
import { createQidianSource, qidianAmount } from "./client";

const NOW = Date.parse("2026-12-22T04:00:00Z");

function page(pageData: unknown): string {
  const context = JSON.stringify({ pageContext: { pageProps: { pageData } } });
  return `<html><script id="vite-plugin-ssr_pageContext" type="application/json">${context}</script></html>`;
}

function record(bid: string, rankNum: number, rankCnt?: string) {
  return {
    bid,
    rankNum,
    bName: `书${bid}`,
    bAuth: "作者",
    desc: "　　第一行<br>　　第二行",
    cnt: "78.27万字",
    cat: "甲",
    ...(rankCnt ? { rankCnt } : {})
  };
}

const filters = [
  {
    key: "catId",
    selectedIndex: 0,
    items: [
      { text: "全站", value: -1 },
      { text: "甲", value: 21 },
      { text: "乙", value: 20109 }
    ]
  },
  {
    key: "yearmonth",
    selectedIndex: 0,
    items: [
      { text: "当月", value: "202612" },
      { text: "11月", value: "202611" }
    ]
  }
];

function rank(...records: unknown[]): string {
  return page({ records, filters });
}

function book(info: Record<string, unknown> = {}): string {
  return page({
    bookInfo: {
      collect: 4787,
      wordsCnt: 154968,
      bookStatus: "连载",
      updTimes: 1797921234,
      desc: "　　完整简介\n\n　　第二段",
      ...info
    }
  });
}

function source(pages: Record<string, string | number>) {
  const requested: string[] = [];
  const fetch = async (url: string): Promise<Response> => {
    const path = url.replace("https://m.qidian.com", "");
    requested.push(path);
    const answer = pages[path] ?? 500;
    return typeof answer === "number"
      ? new Response("", { status: answer })
      : new Response(answer);
  };
  return {
    requested,
    source: createQidianSource(fetch, { now: () => NOW, bookGapMs: 0 })
  };
}

describe("Qidian ranking source", () => {
  it("reads amounts the way the site abbreviates them", () => {
    expect(
      ["6.43万月票", "966月票", "1.2亿", "78.27万字"].map(qidianAmount)
    ).toEqual([64_300, 966, 120_000_000, 782_700]);
    expect(qidianAmount("月票")).toBeNaN();
  });

  it("lists both boards for every category except the whole site", async () => {
    const scan = await source({ "/rank/yuepiao/": rank() }).source.openScan();
    expect(scan.targets).toEqual([
      { board: "monthly", categoryId: "21", categoryName: "甲" },
      { board: "monthly", categoryId: "20109", categoryName: "乙" },
      { board: "signed", categoryId: "21", categoryName: "甲" },
      { board: "signed", categoryId: "20109", categoryName: "乙" }
    ]);
  });

  it("loads monthly tickets together with last month's board", async () => {
    const { source: qidian, requested } = source({
      "/rank/yuepiao/": rank(),
      "/rank/yuepiao/catid21/": rank(
        record("1", 1, "6.43万月票"),
        record("2", 2, "966月票")
      ),
      "/rank/yuepiao/catid21/202611/": rank(
        record("9", 1, "9万月票"),
        record("1", 2, "8.1万月票")
      )
    });
    const scan = await qidian.openScan();
    const board = await scan.fetch(scan.targets[0]!);
    expect(requested).toHaveLength(3);
    expect(board).toMatchObject({
      categoryId: "21",
      publishedAt: NOW,
      previous: [
        ["9", 90_000],
        ["1", 81_000]
      ]
    });
    expect(board.books[0]).toEqual({
      bookId: "1",
      title: "书1",
      author: "作者",
      intro: "第一行\n第二行",
      score: 64_300,
      words: 782_700,
      finished: null,
      position: 1,
      positionDelta: 1,
      updatedAt: 0,
      url: "https://www.qidian.com/book/1/",
      coverUrl: "https://bookcover.yuewen.com/qdbimg/349573/1/180"
    });
    expect(board.books[1]).toMatchObject({ score: 966, positionDelta: 0 });
  });

  it("counts collections on book pages and skips removed books", async () => {
    const { source: qidian } = source({
      "/rank/yuepiao/": rank(),
      "/rank/sign/catid21/": rank(
        record("1", 1),
        record("2", 2),
        record("3", 3)
      ),
      "/book/1/": book(),
      "/book/2/": 404,
      "/book/3/": book({ bookStatus: "完本", collect: 0 })
    });
    const scan = await qidian.openScan();
    const board = await scan.fetch(scan.targets[2]!);
    expect(board.previous).toBeUndefined();
    expect(board.books).toMatchObject([
      {
        bookId: "1",
        score: 4787,
        words: 154_968,
        finished: false,
        updatedAt: 1797921234000,
        intro: "完整简介\n第二段"
      },
      { bookId: "3", position: 3, score: 0, finished: true }
    ]);
  });

  it("treats a verification page as unreachable and never as data", async () => {
    await expect(
      source({ "/rank/yuepiao/": 202 }).source.openScan()
    ).rejects.toMatchObject({ failure: "network" });
    const scan = await source({
      "/rank/yuepiao/": rank(),
      "/rank/sign/catid21/": rank(record("1", 1)),
      "/book/1/": 202
    }).source.openScan();
    await expect(scan.fetch(scan.targets[2]!)).rejects.toMatchObject({
      failure: "network"
    });
  });

  it("reports changed pages instead of guessing numbers", async () => {
    await expect(
      source({ "/rank/yuepiao/": "<html></html>" }).source.openScan()
    ).rejects.toMatchObject({ failure: "format" });
    const scan = await source({
      "/rank/yuepiao/": rank(),
      "/rank/yuepiao/catid21/": rank(record("1", 1)),
      "/rank/yuepiao/catid21/202611/": rank(record("1", 1, "1月票")),
      "/rank/sign/catid21/": rank(record("1", 1)),
      "/book/1/": book({ collect: undefined })
    }).source.openScan();
    for (const target of [scan.targets[0]!, scan.targets[2]!])
      await expect(scan.fetch(target)).rejects.toMatchObject({
        failure: "format"
      });
  });
});
