import { describe, expect, it } from "vitest";
import { estimateTextTokens } from "@deepwrite/contracts";
import {
  applyManuscriptPatches,
  formatPatchFailureWithFallback
} from "./manuscript-patch";

describe("PR #4 manuscript local patch engine", () => {
  it("applies single and multiple non-overlapping patches accurately", () => {
    const source = [
      "第一段：码头上的雾很重，陈砚站在木桩旁。",
      "第二段：他低声问：“船什么时候靠岸？”",
      "第三段：老水手没有回头，只把缆绳又绕紧了一圈。"
    ].join("\n\n");

    const res = applyManuscriptPatches(source, [
      {
        original_text: "陈砚站在木桩旁。",
        new_text: "陈砚扶着潮湿的木桩。",
        reason: "增强触感细节"
      },
      {
        original_text: "只把缆绳又绕紧了一圈。",
        new_text: "把渗水的缆绳又死死绕紧了一圈。",
        reason: "强化紧张感"
      }
    ]);

    expect(res).toEqual({
      ok: true,
      appliedCount: 2,
      content: [
        "第一段：码头上的雾很重，陈砚扶着潮湿的木桩。",
        "第二段：他低声问：“船什么时候靠岸？”",
        "第三段：老水手没有回头，把渗水的缆绳又死死绕紧了一圈。"
      ].join("\n\n")
    });
  });

  it("rejects missing, ambiguous, and overlapping edits without corrupting text", () => {
    const source = "甲乙丙丁。甲乙丙丁。戊己庚辛。";

    const missing = applyManuscriptPatches(source, [
      { original_text: "不存在的句子", new_text: "新句子" }
    ]);
    expect(missing).toMatchObject({ ok: false, code: "not_found" });

    const ambiguous = applyManuscriptPatches(source, [
      { original_text: "甲乙丙丁。", new_text: "替换。" }
    ]);
    expect(ambiguous).toMatchObject({ ok: false, code: "multiple_matches" });
    if (!ambiguous.ok) {
      expect(ambiguous.message).toContain("命中 2 处");
    }

    const overlapping = applyManuscriptPatches("一二三四五六七八九十", [
      { original_text: "二三四五", new_text: "AAAA" },
      { original_text: "四五六七", new_text: "BBBB" }
    ]);
    expect(overlapping).toMatchObject({
      ok: false,
      code: "overlapping_edits"
    });
  });

  it("handles Chinese punctuation, full-width spaces, and CRLF/LF normalization", () => {
    const crlfSource =
      "\u3000\u3000“你真的决定了吗？”她问。\r\n\u3000\u3000“决定了。”他答。";

    // Model sends LF in original_text against a CRLF source document
    const res = applyManuscriptPatches(crlfSource, [
      {
        original_text: "“你真的决定了吗？”她问。\n\u3000\u3000“决定了。”",
        new_text: "“你真的不后悔？”她低声问。\n\u3000\u3000“绝不后悔。”"
      }
    ]);

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // Preserves original CRLF convention and full-width indentation
    expect(res.content).toBe(
      "\u3000\u3000“你真的不后悔？”她低声问。\r\n\u3000\u3000“绝不后悔。”他答。"
    );
  });

  it("suggests falling back to full-document write after 2 consecutive patch failures", () => {
    const once = formatPatchFailureWithFallback("未替换：没有找到原文片段", 1);
    expect(once).not.toContain("overwrite_mode=replace_all");

    const twice = formatPatchFailureWithFallback("未替换：没有找到原文片段", 2);
    expect(twice).toContain("连续失败 2 次");
    expect(twice).toContain("overwrite_mode=replace_all");
  });

  it("reduces output tokens by >=60% for local polish compared to full 5,000-char chapter rewrite", () => {
    const paragraph =
      "夜雨敲打着港口仓库的铁皮屋顶，潮气混着机油味从门缝里钻进来，陈砚把怀表按停在十一点四十分。";
    const fullChapter = Array.from(
      { length: 120 },
      (_, idx) => `第${idx + 1}段：${paragraph}`
    ).join("\n\n");
    expect(fullChapter.length).toBeGreaterThan(5_000);

    const patchArgs = JSON.stringify({
      id: "chapter_1",
      document: "body",
      replacements: [
        {
          original_text: `第15段：${paragraph}`,
          new_text:
            "第15段：暴雨砸在港口仓库的铁皮屋顶上，潮气裹着机油味顺着门缝漫进来，陈砚将怀表按停在十一点四十二分。"
        },
        {
          original_text: `第80段：${paragraph}`,
          new_text:
            "第80段：雨势渐歇，铁皮屋顶只剩零星滴水声，陈砚抬眼望向窗外亮起的信号灯。"
        }
      ],
      summary: "局部润色第15段与第80段"
    });
    const fullRewriteArgs = JSON.stringify({
      id: "chapter_1",
      document: "body",
      content: fullChapter,
      overwrite_mode: "replace_all",
      summary: "局部润色第15段与第80段"
    });

    const patchTokens = estimateTextTokens(patchArgs);
    const fullTokens = estimateTextTokens(fullRewriteArgs);
    const reduction = (fullTokens - patchTokens) / fullTokens;
    expect(reduction).toBeGreaterThanOrEqual(0.6);
  });
});
