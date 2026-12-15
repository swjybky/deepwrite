import { describe, expect, it } from "vitest";
import {
  DEFAULT_LONG_AGENT_PROFILES,
  DEFAULT_SHORT_WORKSPACE_AGENT_PROFILES,
  describeDwPresetForRoster,
  type DwPreset,
  type LongWorkspaceRuntimeContext,
  type ShortWorkspaceSnapshot
} from "@deepwrite/contracts";
import {
  assembleSystemPromptForCache,
  computeSharedPrefixRatio,
  sortToolsDeterministically
} from "./prompt-cache-prefix";
import { buildEffectiveSystemPromptParts } from "./prompts-system";
import {
  buildLongFollowUpTurnUserMessageContent,
  buildRuntimeUserPrompt
} from "./prompts";
import { buildSpawnSubagentTool } from "./subagent-runtime";
import { PROPOSAL_SETTLEMENTS_HEADING } from "./write-approval";
import type { AgentRunInput } from "./runtime-types";

function makeLongWorkspace(
  activeChapterCardId: string,
  extraChapterCount = 0
): LongWorkspaceRuntimeContext {
  const chapterCards = [
    {
      id: "chapter_1",
      title: "第一章 风起",
      volumeId: "volume_1",
      primaryArcId: "arc_1" as string | null,
      narrativeOrder: 1,
      bodyStatus: "written" as const
    },
    {
      id: "chapter_2",
      title: "第二章 暗流",
      volumeId: "volume_1",
      primaryArcId: "arc_1" as string | null,
      narrativeOrder: 2,
      bodyStatus: "empty" as const
    },
    ...Array.from({ length: extraChapterCount }, (_, i) => ({
      id: `chapter_${i + 3}`,
      title: `第${i + 3}章 新章`,
      volumeId: "volume_1",
      primaryArcId: "arc_1" as string | null,
      narrativeOrder: i + 3,
      bodyStatus: "empty" as const
    }))
  ];
  return {
    bookId: "book_long_1",
    title: "沧海行",
    activeRoot: "draft",
    activeAgentId: "long",
    activeChapterCardId,
    navigation: {
      schemaVersion: 1,
      bookId: "book_long_1",
      updatedAt: "2026-12-12T00:00:00.000Z",
      committedThroughChapterId: null,
      counts: {
        worldbuildingCategories: 0,
        characters: 0,
        volumes: 1,
        arcs: 1,
        chapterCards: chapterCards.length,
        storyPlots: 0,
        storyEvents: 0,
        foreshadowingThreads: 0,
        committedChapters: 0
      },
      volumes: [{ id: "volume_1", title: "第一卷 启程", order: 1 }],
      arcs: [
        { id: "arc_1", title: "港口风波", volumeId: "volume_1", order: 1 }
      ],
      chapterCards,
      worldbuilding: [],
      characterTypes: [],
      characters: []
    }
  };
}

function makeShortWorkspace(
  activeStageId: string,
  activeSectionId: string,
  sectionTitles: string[]
): ShortWorkspaceSnapshot {
  return {
    id: "short_1",
    title: "短篇测试",
    categories: ["悬疑"],
    activeStageId,
    activeSectionId,
    plotStages: [
      {
        id: "plot_outline",
        title: "大纲",
        description: "剧情大纲",
        content: ""
      }
    ],
    stages: [],
    characterStructure: { format: "text", overview: "" },
    expertDraft: {
      sections: sectionTitles.map((title, idx) => ({
        id: `sec_${idx + 1}`,
        title,
        order: idx + 1,
        body: { content: "" },
        state: { content: "" }
      }))
    }
  } as unknown as ShortWorkspaceSnapshot;
}

describe("PR #2 prompt cache prefix stability", () => {
  it("keeps the long-form static system prompt byte-identical across chapter switches, new chapters, and proposal settlements", () => {
    const profile = DEFAULT_LONG_AGENT_PROFILES[0]!;
    const teamUsage =
      "【智能体团队使用说明】\n讨论创意时直接回答；正文局部修补交正文修补成员。";
    const turn1Input: AgentRunInput = {
      runId: "run-1",
      sessionId: "sess-1",
      prompt: "写第一章",
      longAgentProfile: profile,
      teamUsagePrompt: teamUsage,
      workspaceContext: {
        longWorkspace: makeLongWorkspace("chapter_1", 0),
        attachedSkills: [
          {
            id: "skill-a",
            title: "节奏控制",
            kind: "style",
            source: "attached-skill",
            content: "技能A"
          }
        ]
      }
    };
    const turn2Input: AgentRunInput = {
      runId: "run-2",
      sessionId: "sess-1",
      prompt: "切换到第二章续写，严格遵循本轮技能",
      longAgentProfile: profile,
      teamUsagePrompt: teamUsage,
      proposalSettlements: {
        items: [
          {
            title: "第一章 风起",
            status: "rejected",
            summary: "初稿",
            detail: "节奏太慢"
          }
        ]
      },
      workspaceContext: {
        longWorkspace: makeLongWorkspace("chapter_2", 3),
        attachedSkills: [
          {
            id: "skill-b",
            title: "对话张力",
            kind: "style",
            source: "attached-skill",
            content: "技能B"
          }
        ]
      }
    };

    const sys1 = assembleSystemPromptForCache({
      staticSections: [
        buildEffectiveSystemPromptParts(undefined, turn1Input).staticPrefix,
        turn1Input.teamUsagePrompt
      ]
    });
    const sys2 = assembleSystemPromptForCache({
      staticSections: [
        buildEffectiveSystemPromptParts(undefined, turn2Input).staticPrefix,
        turn2Input.teamUsagePrompt
      ]
    });

    // Byte-for-byte identical static system prompt prefix
    expect(sys1.full).toBe(sys2.full);
    expect(computeSharedPrefixRatio(sys1.full, sys2.full)).toBe(1);

    // Dynamic navigation, settlements, turn skills, and user directives live in user turn (after system prompt)
    const user2 = String(buildLongFollowUpTurnUserMessageContent(turn2Input));
    expect(user2).toContain("chapter_2");
    expect(user2).toContain(PROPOSAL_SETTLEMENTS_HEADING);
    expect(user2).toContain("切换到第二章续写，严格遵循本轮技能");

    // Verify v2.0.2 precedence order in full request payload:
    // teamUsagePrompt (static system) < dynamic navigation/settlements < turn skill < user directive
    const firstTurnUser = buildRuntimeUserPrompt(turn1Input);
    const fullTurn1 = `${sys1.full}\n\n${firstTurnUser}`;
    expect(fullTurn1.indexOf(teamUsage)).toBeLessThan(
      fullTurn1.indexOf("节奏控制")
    );
    expect(fullTurn1.indexOf("节奏控制")).toBeLessThan(
      fullTurn1.indexOf("写第一章")
    );
  });

  it("places short/script static rules and team instructions before dynamic directory/stage suffix (shared prefix >= 75%)", () => {
    const profile = DEFAULT_SHORT_WORKSPACE_AGENT_PROFILES[0]!;
    const teamUsage = "【智能体团队使用说明】\n局部修补派给润色成员。";
    const toolNames = ["create", "edit", "read", "spawn_subagent"];

    const input1: AgentRunInput = {
      runId: "r1",
      sessionId: "s1",
      prompt: "写第一节",
      agentProfile: profile,
      teamUsagePrompt: teamUsage,
      workspaceContext: {
        shortWorkspace: makeShortWorkspace("draft", "sec_1", ["第一节"])
      }
    };
    const input2: AgentRunInput = {
      runId: "r2",
      sessionId: "s1",
      prompt: "写第二节",
      agentProfile: profile,
      teamUsagePrompt: teamUsage,
      workspaceContext: {
        shortWorkspace: makeShortWorkspace("draft", "sec_2", [
          "第一节",
          "第二节",
          "第三节"
        ])
      }
    };

    const parts1 = buildEffectiveSystemPromptParts(
      undefined,
      input1,
      toolNames
    );
    const parts2 = buildEffectiveSystemPromptParts(
      undefined,
      input2,
      toolNames
    );

    expect(parts1.staticPrefix).toBe(parts2.staticPrefix);

    const assembled1 = assembleSystemPromptForCache({
      staticSections: [parts1.staticPrefix, teamUsage],
      dynamicSections: [parts1.dynamicSuffix]
    });
    const assembled2 = assembleSystemPromptForCache({
      staticSections: [parts2.staticPrefix, teamUsage],
      dynamicSections: [parts2.dynamicSuffix]
    });

    expect(assembled1.staticPrefix).toBe(assembled2.staticPrefix);
    expect(
      computeSharedPrefixRatio(assembled1.full, assembled2.full)
    ).toBeGreaterThanOrEqual(0.75);
    expect(assembled2.full).toContain("第三节");
  });

  it("produces deterministic DW preset roster and spawn_subagent schema hash up to 64 modes regardless of input order", () => {
    const modes = Array.from({ length: 64 }, (_, i) => ({
      id: `mode_${String(i).padStart(2, "0")}`,
      name: `模式${i}`,
      requiredInputs: i % 2 === 0 ? ["state", "rules"] : ["characters"],
      selection: {}
    }));
    const presetA = {
      id: "preset_1",
      name: "测试预设",
      groups: [],
      modes
    } as unknown as DwPreset;
    const presetB = {
      id: "preset_1",
      name: "测试预设",
      groups: [],
      modes: [...modes].reverse()
    } as unknown as DwPreset;

    const enabledModes = modes.map((m) => m.id);
    const rosterA = describeDwPresetForRoster(presetA, {
      defaultMode: "mode_00",
      enabledModes
    });
    const rosterB = describeDwPresetForRoster(presetB, {
      defaultMode: "mode_00",
      enabledModes: [...enabledModes].reverse()
    });
    expect(rosterA).toBe(rosterB);

    const defs = [
      {
        id: "z-reviewer",
        name: "审查员",
        description: "只读审查",
        systemPrompt: "审",
        enabled: true,
        agentMode: "pure-read" as const
      },
      {
        id: "a-polisher",
        name: "修补员",
        description: "局部修补",
        systemPrompt: "修",
        enabled: true,
        agentMode: "standard" as const
      }
    ];
    const toolA = buildSpawnSubagentTool({
      definitions: defs,
      workspaceAccess: "long"
    } as never);
    const toolB = buildSpawnSubagentTool({
      definitions: [...defs].reverse(),
      workspaceAccess: "long"
    } as never);

    expect(toolA?.description).toBe(toolB?.description);
    expect(JSON.stringify(toolA?.parameters)).toBe(
      JSON.stringify(toolB?.parameters)
    );
  });

  it("sorts tools deterministically by name without mutating the input array", () => {
    const original = [{ name: "write" }, { name: "ask" }, { name: "edit" }];
    const sorted = sortToolsDeterministically(original);
    expect(sorted.map((t) => t.name)).toEqual(["ask", "edit", "write"]);
    expect(original.map((t) => t.name)).toEqual(["write", "ask", "edit"]);
  });
});
