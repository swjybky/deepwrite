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

  it("strips multi-line HTML comments while preserving UTF-16 paragraph offsets", () => {
    const p1 = "第一段正文。\n";
    const comment = "<!--\n隐藏大纲 > 剧透 🐳\n第二行隐藏备注\n-->\n";
    const p2 = "第二段正文。\n";
    const inlineCommentStart = "前文。<!-- 跨行开始\n";
    const inlineCommentEnd = "跨行隐藏 -->后文。";
    const text = p1 + comment + p2 + inlineCommentStart + inlineCommentEnd;

    const segments = splitTtsSegments(text);
    expect(segments).toEqual([
      { text: "第一段正文。", paragraphStart: 0 },
      { text: "第二段正文。", paragraphStart: p1.length + comment.length },
      {
        text: "前文。",
        paragraphStart: p1.length + comment.length + p2.length
      },
      {
        text: "后文。",
        paragraphStart:
          p1.length + comment.length + p2.length + inlineCommentStart.length
      }
    ]);
    const joined = segments.map((s) => s.text).join(" ");
    expect(joined).not.toContain("隐藏");
    expect(joined).not.toContain("剧透");
    expect(joined).not.toContain("<!--");
    expect(joined).not.toContain("-->");
    expect(prepareTextForTts(text)).not.toContain("隐藏");
  });

  it("strips multi-line Markdown images without leaking alt text or URLs", () => {
    const p1 = "开篇句子。\n";
    const multiAltImage =
      "![跨行图注第一行 🐳\n跨行图注第二行](https://example.test/secret-alt.png)\n";
    const multiUrlImage =
      '![另一张图](\nhttps://example.test/secret-url.png\n"隐藏标题"\n)\n';
    const p2 = "结尾句子。";
    const text = p1 + multiAltImage + multiUrlImage + p2;

    const segments = splitTtsSegments(text);
    expect(segments).toEqual([
      { text: "开篇句子。", paragraphStart: 0 },
      {
        text: "结尾句子。",
        paragraphStart: p1.length + multiAltImage.length + multiUrlImage.length
      }
    ]);
    expect(prepareTextForTts(text)).toBe("开篇句子。\n\n结尾句子。");
  });

  it("keeps visible labels of multi-line Markdown links and drops hidden URLs with accurate offsets", () => {
    const p1 = "前文。\n";
    const multiLabel =
      "[第一行链接\n第二行链接](https://example.test/secret-label)\n";
    const multiUrl =
      "[可见文字](\nhttps://example.test/secret-multiline-url\n)\n";
    const balancedUrl =
      "参考[百科](https://example.test/wiki/Foo_(bar))说明。\n";
    const p2 = "尾段。";
    const text = p1 + multiLabel + multiUrl + balancedUrl + p2;

    const segments = splitTtsSegments(text);
    expect(segments).toEqual([
      { text: "前文。", paragraphStart: 0 },
      { text: "第一行链接", paragraphStart: p1.length },
      {
        text: "第二行链接",
        paragraphStart: p1.length + "[第一行链接\n".length
      },
      { text: "可见文字", paragraphStart: p1.length + multiLabel.length },
      {
        text: "参考百科说明。",
        paragraphStart: p1.length + multiLabel.length + multiUrl.length
      },
      {
        text: "尾段。",
        paragraphStart:
          p1.length + multiLabel.length + multiUrl.length + balancedUrl.length
      }
    ]);
    const joined = segments.map((s) => s.text).join(" ");
    expect(joined).not.toContain("example.test");
    expect(joined).not.toContain("secret");
  });

  it("handles combined multi-line Markdown constructs with CRLF and preserves offsets", () => {
    const part1 = "> # 章节标题\r\n";
    const part2 =
      "[![跨行\r\n图标](https://example.test/img.png)](https://example.test/wrap)\r\n";
    const part3 =
      "[**加粗链接**<!--\r\n内部隐藏 🐳\r\n-->`行内代码`](https://example.test/combo)\r\n";
    const part4 = "```md\r\n<!-- 未闭合注释\r\n```\r\n";
    const part5 = "最终正文。";
    const text = part1 + part2 + part3 + part4 + part5;

    const segments = splitTtsSegments(text);
    expect(segments).toEqual([
      { text: "章节标题", paragraphStart: 0 },
      { text: "加粗链接", paragraphStart: part1.length + part2.length },
      {
        text: "行内代码",
        paragraphStart:
          part1.length +
          part2.length +
          "[**加粗链接**<!--\r\n内部隐藏 🐳\r\n".length
      },
      {
        text: "最终正文。",
        paragraphStart:
          part1.length + part2.length + part3.length + part4.length
      }
    ]);
    const joined = segments.map((s) => s.text).join(" ");
    expect(joined).not.toContain("example.test");
    expect(joined).not.toContain("内部隐藏");
    expect(joined).not.toContain("未闭合注释");
  });

  it("does not swallow following prose on a stray unclosed comment token", () => {
    const p1 = "注释以 `<!--` 开头。\n\n";
    const p2 = "下一段正文。";
    const segments = splitTtsSegments(p1 + p2);
    expect(segments).toEqual([
      { text: "注释以 <!-- 开头。", paragraphStart: 0 },
      { text: "下一段正文。", paragraphStart: p1.length }
    ]);
  });

  it("strips multi-line HTML tags without eating prose angle brackets", () => {
    const tagOpen = '<div\n  class="secret">\n';
    const visible = "可见内容。\n";
    const tagClose = "</div>\n";
    const math1 = "当 x < 5 时。\n";
    const math2 = "当 y > 3 时。";
    const text = tagOpen + visible + tagClose + math1 + math2;
    expect(splitTtsSegments(text)).toEqual([
      { text: "可见内容。", paragraphStart: tagOpen.length },
      {
        text: "当 x < 5 时。",
        paragraphStart: tagOpen.length + visible.length + tagClose.length
      },
      {
        text: "当 y > 3 时。",
        paragraphStart:
          tagOpen.length + visible.length + tagClose.length + math1.length
      }
    ]);
  });
});
