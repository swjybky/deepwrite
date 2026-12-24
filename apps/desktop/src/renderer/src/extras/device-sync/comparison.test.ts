import { describe, expect, it } from "vitest";
import type { SyncItem } from "@deepwrite/contracts/renderer";
import { compareSyncItems, type CompareLine } from "./comparison";

const work = (value: Partial<SyncItem> = {}): SyncItem => ({
  kind: "book",
  id: "sample",
  title: "第七码头",
  files: {
    "deepwrite.json": JSON.stringify({
      id: "sample",
      title: "第七码头",
      updatedAt: "2026-12-23T00:00:00.000Z",
      documents: [{ id: "plot", path: "stages/plot.md", title: "剧情设计" }]
    }),
    "stages/plot.md": "第一段一样\n码头的潮水漫过台阶，他往回走。\n最后一段一样"
  },
  ...value
});
const marked = (lines: CompareLine[]) =>
  lines.map(({ text, mark }) => (mark ? text.slice(...mark) : null));

describe("compare two versions", () => {
  it("names the document and marks only the words that differ", () => {
    const local = work();
    const cloud = work({
      files: {
        ...local.files,
        "stages/plot.md":
          "第一段一样\n码头的仓库起了火，他往回走。\n最后一段一样"
      }
    });
    const [block, ...rest] = compareSyncItems(local, cloud, ["stages/plot.md"]);
    expect(rest).toEqual([]);
    expect(block?.title).toBe("剧情设计");
    expect(marked(block!.local)).toEqual([null, "潮水漫过台阶", null]);
    expect(marked(block!.cloud)).toEqual([null, "仓库起了火", null]);
  });

  it("shows settings as words, without ids and dates", () => {
    const local = work();
    const settings = JSON.parse(local.files["deepwrite.json"]!);
    settings.updatedAt = "2026-12-24T00:00:00.000Z";
    settings.documents[0].title = "大纲";
    const cloud = work({
      files: { ...local.files, "deepwrite.json": JSON.stringify(settings) }
    });
    const [block] = compareSyncItems(local, cloud, ["deepwrite.json"]);
    expect(marked(block!.local).filter(Boolean)).toEqual(["剧情设计"]);
    expect(marked(block!.cloud).filter(Boolean)).toEqual(["大纲"]);
  });

  it("covers every differing part when the whole work is in conflict", () => {
    const local = work();
    const cloud = work({
      title: "第八码头",
      files: { "stages/plot.md": "重写了" }
    });
    expect(
      compareSyncItems(local, cloud, ["作品"]).map((block) => block.title)
    ).toEqual(["名称", "目录和设置", "剧情设计"]);
  });
});
