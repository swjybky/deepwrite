import { describe, expect, it } from "vitest";
import {
  appendManualRevisionExperience as append,
  joinManualRevisionShareFile as join,
  manualRevisionShareFileName as fileName,
  manualRevisionShareFileTitle as fileTitle,
  splitManualRevisionShareFile as split
} from "./manual-revision-share";

describe("manual revision share file", () => {
  it("keeps an experience-only file as plain Markdown", () => {
    const experience = "# 规则\n\n- 少用形容词\n";
    expect(join({ experience, records: [] })).toBe(experience);
    expect(split(experience)).toEqual({ experience, records: [] });
  });
  it("round-trips records whose text contains its own markers", () => {
    const marker = "<!-- dw:record=mr_fake -->";
    const experience = `规则\n${marker}\n<!--\\ dw:record=mr_x -->`;
    const records = [
      { id: "mr_one", text: `---\na: 1\n---\n\n${marker}\n正文\n` },
      { id: "mr_two", text: "---\nb: 2\n---\n\n第二条\n" }
    ];
    const file = join({ experience, records });
    const expected = { experience, records: records.map(({ text }) => text) };
    expect(split(file)).toEqual(expected);
    expect(split("\uFEFF" + file.replaceAll("\n", "\r\n"))).toEqual(expected);
  });
  it("reads a file that only carries records", () => {
    const text = "---\na: 1\n---\n";
    const file = join({ experience: "", records: [{ id: "mr_a", text }] });
    expect(split(file)).toEqual({ experience: "", records: [text] });
  });
});

describe("appending experience", () => {
  it("adds the source under a heading and leaves existing text alone", () => {
    expect(append("本书规则\n\n", " 新规则\n", "来自《甲》")).toBe(
      "本书规则\n\n# 来自《甲》\n\n新规则\n"
    );
    expect(append("", "新规则", "来自《甲》")).toBe("# 来自《甲》\n\n新规则\n");
  });
  it("skips empty and already included experience", () => {
    const once = append("本书规则", "a\r\nb", "来自《甲》")!;
    expect(append(once, "a\nb", "来自《甲》")).toBeNull();
    expect(append("本书规则", " \n", "来自《甲》")).toBeNull();
  });
});

describe("share file names", () => {
  it("recovers the book title from its own names", () => {
    for (const locale of ["zh-CN", "en-US"])
      for (const records of [true, false])
        expect(fileTitle(fileName("雨夜 · 旧书店", { records, locale }))).toBe(
          "雨夜 · 旧书店"
        );
    expect(fileTitle("雨夜 · 改稿经验 (2).md")).toBe("雨夜");
    expect(fileTitle("朋友的经验.txt")).toBe("朋友的经验");
    expect(fileName('a/b:"c"', { records: false, locale: "zh-CN" })).toBe(
      "a_b__c_ · 沉淀经验.md"
    );
  });
});
