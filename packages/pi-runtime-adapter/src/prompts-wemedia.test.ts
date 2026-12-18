import { describe, expect, it } from "vitest";
import {
  DEFAULT_WEMEDIA_SUBAGENTS,
  WEMEDIA_AGENT_SYSTEM_PROMPTS
} from "@deepwrite/contracts";
import {
  buildEffectiveSystemPrompt,
  buildDeepWriteSystemPrompt,
  buildRuntimeUserPrompt
} from "./prompts";
import {
  renderWeMediaWorkspaceDirectory,
  renderWeMediaStageContext
} from "./prompts-wemedia";
import { bookImagePreservationRule } from "./prompts-book-images";
import { webSearchPromptForProvider } from "./web-search/prompt";
import { runtimeConfig } from "./web-search/test-support";
import { article, articleRun } from "./wemedia.test-support";
import { workspaceContextTask } from "./workspace-context-policy";
import { conversationAgentKey } from "./conversation-agent-rebuild";
import { planWorkspaceRun } from "./workspace-run-plan";

describe("WeMedia prompts", () => {
  it("orders editable instructions, live stages, write rules, illustrations, web and enabled delegation", () => {
    const workspace = article("不能注入的作品原文");
    workspace.activeStageId = "stage_0";
    const input = articleRun(workspace);
    input.wemediaAgentProfile = {
      ...input.wemediaAgentProfile!,
      systemPrompt: "自定义主创角色"
    };
    input.webSearch = runtimeConfig();
    input.webSearchEnabled = true;
    input.subagentDefinitions = DEFAULT_WEMEDIA_SUBAGENTS.map((member) => ({
      ...member,
      enabled: member.id !== "article_polisher"
    }));
    const prompt = buildEffectiveSystemPrompt(undefined, input, [
      "read",
      "edit",
      "spawn_subagent",
      "web_search"
    ]);
    let index = -1;
    for (const part of [
      buildDeepWriteSystemPrompt("zh-CN"),
      "自定义主创角色",
      workspace.agentsMd,
      renderWeMediaWorkspaceDirectory(workspace),
      renderWeMediaStageContext(workspace),
      "上游阶段",
      "直接写",
      "统计数据",
      "images/",
      "> [配图建议：画面说明｜比例｜图注]",
      "topic、outline、body",
      "用户审批",
      bookImagePreservationRule("zh-CN"),
      webSearchPromptForProvider("deepseek", "zh-CN"),
      "spawn_subagent",
      "fact_tone_reviewer"
    ]) {
      const next = prompt.indexOf(part, index + 1);
      expect(next, part).toBeGreaterThan(index);
      index = next;
    }
    expect(prompt).toContain(
      "访谈0 (id=stage_0, role=custom, characterCount=0) 核查访谈记录"
    );
    expect(prompt).toContain("当前焦点 访谈0 (activeStageId=stage_0)");
    expect(prompt).not.toMatch(
      /article_polisher|不能注入的作品原文|query_linked_material_entries|load_skill/
    );
    expect(
      buildEffectiveSystemPrompt(undefined, input, ["read"])
    ).not.toContain("spawn_subagent");
  });
  it("uses the localized default and the actual directory when a builtin is disabled", () => {
    const workspace = article();
    workspace.stages = workspace.stages.filter((stage) => stage.id !== "topic");
    const input = articleRun(workspace);
    delete input.wemediaAgentProfile;
    input.promptLocale = "en-US";
    input.webSearch = runtimeConfig();
    input.subagentDefinitions = DEFAULT_WEMEDIA_SUBAGENTS.map((member) => ({
      ...member,
      enabled: false
    }));
    const prompt = buildEffectiveSystemPrompt(undefined, input);
    expect(prompt).toContain(WEMEDIA_AGENT_SYSTEM_PROMPTS["en-US"]);
    expect(prompt).toContain("Current focus 正文 (activeStageId=body)");
    expect(prompt).not.toMatch(/id=topic|web_search|spawn_subagent/);
    expect(workspaceContextTask(input)).toBe("wemedia");
    expect(conversationAgentKey(input)).toContain(workspace.id);
    expect(
      planWorkspaceRun(input, { toolExecutionHooks: {} })
        .portableToolSchemaProfile
    ).toBe("writing-workspace");
  });
  it("resends linked directories and review outcomes without embedding skill bodies", () => {
    const input = articleRun();
    input.workspaceContext!.attachedSkills = [
      {
        id: "s",
        title: "写作方法",
        source: "attached-skill",
        content: "保密技能正文"
      }
    ];
    input.proposalSettlements = {
      items: [{ title: "提案反馈", status: "rejected" }]
    };
    const user = buildRuntimeUserPrompt(input);
    expect(user).toContain("load_skill");
    expect(user).toContain("写作方法");
    expect(user).toContain("提案反馈");
    expect(user).toContain(input.prompt);
    expect(user).not.toContain("保密技能正文");
  });

  it("includes AGENTS.md long-term maintenance rules and restraint boundaries in zh-CN and en-US", () => {
    const zh = buildEffectiveSystemPrompt(undefined, articleRun(), [
      "read",
      "edit"
    ]);
    expect(zh).toContain('kind="agents_md"');
    expect(zh).toContain("长期记住");
    expect(zh).toContain("一次性临时指令");

    const enInput = articleRun();
    enInput.promptLocale = "en-US";
    const en = buildEffectiveSystemPrompt(undefined, enInput, ["read", "edit"]);
    expect(en).toContain('kind="agents_md"');
    expect(en).toContain("long-term");
    expect(en).toContain("one-off");
  });
});
