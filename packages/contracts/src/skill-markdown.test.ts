import { describe, expect, it } from "vitest";
import { parseSkillMarkdown } from "./skill-markdown";
import { updateSkillMarkdownMetadata } from "./skill-markdown-edit";

describe("parseSkillMarkdown with optional context_retention", () => {
  it("parses legacy skill markdown without context_retention", () => {
    const legacy = [
      "---",
      "name: 悬疑节奏",
      "description: 控制章节悬念与信息释放节奏",
      "---",
      "每章末尾保留一个未解悬念。"
    ].join("\n");

    const parsed = parseSkillMarkdown(legacy);
    expect(parsed).toEqual({
      valid: true,
      name: "悬疑节奏",
      description: "控制章节悬念与信息释放节奏",
      body: "每章末尾保留一个未解悬念。"
    });
  });

  it.each(["persistent", "turn", "chapter"] as const)(
    "parses valid context_retention=%s",
    (retention) => {
      const md = [
        "---",
        "name: 测试技能",
        "description: 说明",
        `context_retention: ${retention}`,
        "---",
        "正文规则内容。"
      ].join("\n");

      const parsed = parseSkillMarkdown(md);
      expect(parsed).toEqual({
        valid: true,
        name: "测试技能",
        description: "说明",
        body: "正文规则内容。",
        contextRetention: retention
      });
    }
  );

  it("rejects unknown context_retention values", () => {
    const md = [
      "---",
      "name: 测试技能",
      "description: 说明",
      "context_retention: forever",
      "---",
      "正文规则内容。"
    ].join("\n");

    const parsed = parseSkillMarkdown(md);
    expect(parsed).toMatchObject({
      valid: false,
      code: "invalid-context-retention"
    });
  });

  it("preserves context_retention when updating skill metadata", () => {
    const md = [
      "---",
      "name: 旧名",
      "description: 旧说明",
      "context_retention: chapter",
      "---",
      "技能正文。"
    ].join("\n");

    const updated = updateSkillMarkdownMetadata(md, {
      name: "新名",
      description: "新说明"
    });
    expect(updated.updated).toBe(true);
    if (!updated.updated) return;
    const reparsed = parseSkillMarkdown(updated.content);
    expect(reparsed).toEqual({
      valid: true,
      name: "新名",
      description: "新说明",
      body: "技能正文。",
      contextRetention: "chapter"
    });
  });
});
