import { describe, expect, it, vi } from "vitest";
import type {
  AssistantMessage,
  ToolResultMessage
} from "@earendil-works/pi-ai";
import { resolveContextBudget } from "./budget";
import { assistant, manager, model, user } from "./context.test-support";
import { WORKSPACE_TOOL_COMPACTORS } from "../../workspace-context-policy";
import { rehydrateWorkspaceContext } from "../../workspace-context-recovery";
import type { AgentRunInput } from "../../runtime-types";

describe("PR #3 staged writing watermark and skill TTL", () => {
  it("lowers softPruneAt for writing tasks and respects focused-writing profile", () => {
    const largeModel = { contextWindow: 256_000, maxTokens: 16_384 };

    const longBudget = resolveContextBudget(
      largeModel,
      { budgetTokens: 160_000 },
      "long"
    );
    expect(longBudget.working).toBe(160_000);
    expect(longBudget.pruneAt).toBe(80_000);
    // min(160_000 * 0.35 = 56_000, 48_000) = 48_000
    expect(longBudget.softPruneAt).toBe(48_000);

    const chatBudget = resolveContextBudget(
      largeModel,
      { budgetTokens: 160_000 },
      "chat"
    );
    expect(chatBudget.softPruneAt).toBe(chatBudget.pruneAt);

    const focusedBudget = resolveContextBudget(
      largeModel,
      { budgetTokens: 160_000, writingProfile: "focused-writing" },
      "long"
    );
    expect(focusedBudget.working).toBe(64_000);
    expect(focusedBudget.softPruneAt).toBe(Math.floor(64_000 * 0.35));
  });

  it("soft-prunes old thinking blocks and stale tool outputs between softPruneAt and pruneAt without calling summary model", async () => {
    const summarySpy = vi.fn();
    const thinkingAssistant: AssistantMessage = {
      ...assistant(),
      content: [
        { type: "thinking", thinking: "旧思考过程。".repeat(2_000) },
        {
          type: "toolCall",
          id: "read-old",
          name: "read",
          arguments: { id: "ch-1", document: "body" }
        }
      ]
    };
    const oldReadResult: ToolResultMessage = {
      role: "toolResult",
      toolCallId: "read-old",
      toolName: "read",
      content: [{ type: "text", text: "第一章历史正文内容。".repeat(2_500) }],
      isError: false,
      timestamp: 2
    };

    const { agent, guard } = manager(
      [user("开始"), thinkingAssistant, oldReadResult, assistant("读完了")],
      {
        model: { ...model, contextWindow: 200_000, maxTokens: 16_384 },
        policy: {
          settings: {
            enabled: true,
            budgetTokens: 160_000,
            softPruneTokens: 4_000
          },
          task: "long",
          toolCompactors: WORKSPACE_TOOL_COMPACTORS
        },
        streamFn: () => {
          summarySpy();
          throw new Error("summary model must not be called during soft prune");
        }
      }
    );

    const incoming = user("继续写第二章", 10);
    guard.noteRunStart(incoming, incoming.content);
    await guard.beforeRun(incoming);

    expect(summarySpy).not.toHaveBeenCalled();
    const prunedAssistant = agent.state.messages.find(
      (m): m is AssistantMessage =>
        m.role === "assistant" &&
        m.content.some((b) => b.type === "toolCall" && b.id === "read-old")
    );
    expect(prunedAssistant).toBeDefined();
    expect(prunedAssistant!.content.some((b) => b.type === "thinking")).toBe(
      false
    );

    const prunedRead = agent.state.messages.find(
      (m): m is ToolResultMessage =>
        m.role === "toolResult" && m.toolCallId === "read-old"
    );
    expect(prunedRead).toBeDefined();
    expect(JSON.stringify(prunedRead!.content)).toContain("原文已移出上下文");
  });

  it("governs skill rehydration by context_retention while protecting current-turn skills (v2.0.2)", async () => {
    const persistentSkill = [
      "---",
      "name: 核心文风",
      "description: 全书统一冷峻白描文风",
      "context_retention: persistent",
      "---",
      "禁用感叹号，保持短句冷峻叙事。"
    ].join("\n");
    const turnSkill = [
      "---",
      "name: 单步检查清单",
      "description: 仅用于本步的自查清单",
      "context_retention: turn",
      "---",
      "逐项核对时间线、道具去向、人物称呼。"
    ].join("\n");
    const chapterSkill = [
      "---",
      "name: 本章动作戏技巧",
      "description: 本章打斗分镜参考",
      "context_retention: chapter",
      "---",
      "动作描写控制节奏，每三句切换一次镜头。"
    ].join("\n");

    const input: AgentRunInput = {
      runId: "run-rehydrate",
      sessionId: "sess-1",
      prompt: "续写下一章",
      workspaceContext: {
        attachedSkills: [
          {
            id: "s-persist",
            title: "核心文风",
            source: "attached-skill",
            content: persistentSkill
          },
          {
            id: "s-turn",
            title: "单步检查清单",
            source: "attached-skill",
            content: turnSkill
          },
          {
            id: "s-chapter",
            title: "本章动作戏技巧",
            source: "attached-skill",
            content: chapterSkill
          }
        ]
      }
    };

    const refs = {
      read: [],
      proposed: [],
      skills: ["核心文风", "单步检查清单", "本章动作戏技巧"],
      materials: []
    };

    // Earlier-turn skills: persistent stays full, turn/chapter degrade to index entries
    const rehydratedEarlier = await rehydrateWorkspaceContext(
      input,
      "general",
      refs,
      10_000
    );
    expect(rehydratedEarlier).toContain("禁用感叹号，保持短句冷峻叙事。");
    expect(rehydratedEarlier).toContain("技能索引：单步检查清单");
    expect(rehydratedEarlier).not.toContain(
      "逐项核对时间线、道具去向、人物称呼。"
    );
    expect(rehydratedEarlier).toContain("技能索引：本章动作戏技巧");
    expect(rehydratedEarlier).not.toContain(
      "动作描写控制节奏，每三句切换一次镜头。"
    );

    // Current-turn active skill: ALWAYS preserved at full fidelity even if context_retention=turn
    const rehydratedCurrentTurn = await rehydrateWorkspaceContext(
      input,
      "general",
      refs,
      10_000,
      new Set(["单步检查清单"])
    );
    expect(rehydratedCurrentTurn).toContain(
      "逐项核对时间线、道具去向、人物称呼。"
    );
    expect(rehydratedCurrentTurn).not.toContain("技能索引：单步检查清单");
  });
});
