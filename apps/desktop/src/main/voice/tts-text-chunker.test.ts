import { describe, expect, it } from "vitest";
import { prepareTextForTts, splitTtsSegments } from "./tts-text-chunker";

describe("prepareTextForTts", () => {
  it("removes Markdown syntax without losing spoken prose", () => {
    const cleaned = prepareTextForTts(`
# 第一章

这是**加粗**、*斜体*、~~删除~~与\`行内代码\`。

![插图](https://example.test/image.png)

[链接文字](https://example.test/page)结束。

> 引用内容
---
\`\`\`ts
const hidden = true;
\`\`\`
最后一段。
`);
    expect(cleaned).not.toContain("#");
    expect(cleaned).not.toContain("**");
    expect(cleaned).not.toContain("~~");
    expect(cleaned).not.toContain("`");
    expect(cleaned).not.toContain("example.test");
    expect(cleaned).not.toContain("hidden");
    expect(cleaned).not.toContain("插图");
    expect(cleaned).toContain("这是加粗、斜体、删除与行内代码。");
    expect(cleaned).toContain("链接文字结束。");
    expect(cleaned).toContain("引用内容");
    expect(cleaned).toContain("最后一段。");
    expect(cleaned).not.toMatch(/\n{3,}/u);
  });

  it("normalizes whitespace and returns an empty string for blank input", () => {
    expect(prepareTextForTts("  第一段。  \n\n\n\n第二段。  ")).toBe(
      "第一段。\n\n第二段。"
    );
    expect(prepareTextForTts("   ")).toBe("");
  });
});

describe("splitTtsSegments", () => {
  it("returns no segments for blank or punctuation-only text", () => {
    expect(splitTtsSegments("")).toEqual([]);
    expect(splitTtsSegments("。。。！！！")).toEqual([]);
    expect(splitTtsSegments("。。。\n\n正文。")).toEqual([
      { text: "正文。", paragraphStart: 5 }
    ]);
  });

  it("tracks repeated lines across markup, CRLF, skipped code and long splits", () => {
    const prefix = "**灯亮了**。\r\n\r\n```ts\nconst 🐳 = 1;\n```\n![图](a)\n";
    const next = "灯亮了。\n";
    const start = prefix.length + next.length;
    expect(splitTtsSegments(prefix + next + "字".repeat(300))).toEqual([
      { text: "灯亮了。", paragraphStart: 0 },
      { text: "灯亮了。", paragraphStart: prefix.length },
      { text: "字".repeat(260), paragraphStart: start },
      { text: "字".repeat(40), paragraphStart: start }
    ]);
  });

  it("keeps the first segment short and every segment under the hard cap", () => {
    const text =
      "清晨的风穿过窗棂，带来一点凉意，让人忍不住深吸一口气。" +
      "他打开电脑，准备继续写作，却发现昨天保存的草稿不见了。" +
      "\n\n" +
      "他没有慌张，而是先检查了自动备份，又翻看了最近的历史版本。".repeat(8);
    const segments = splitTtsSegments(text).map((segment) => segment.text);
    expect(segments.length).toBeGreaterThan(1);
    expect(segments[0]!.length).toBeLessThanOrEqual(55);
    for (const segment of segments) {
      expect(segment.length).toBeLessThanOrEqual(260);
      expect(segment.trim()).toBe(segment);
      expect(segment).toMatch(/[\p{L}\p{N}]/u);
    }
    expect(segments.join("")).toBe(text.replace(/\s+/gu, ""));
  });

  it("hard-splits text without any natural boundary", () => {
    const segments = splitTtsSegments("字".repeat(700));
    expect(segments.map((segment) => segment.text.length)).toEqual([
      260, 260, 180
    ]);
  });

  it("prefers paragraph breaks before sentence punctuation", () => {
    const first = "短句。".repeat(25);
    const text = `${first}\n\n第二段内容足够长。`;
    const segments = splitTtsSegments(text).map((segment) => segment.text);
    expect(segments[0]).toBe(first.trim());
    expect(segments[1]).toContain("第二段");
  });
});
