import { describe, expect, it } from "vitest";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type {
  AssistantMessage,
  ToolCall,
  ToolResultMessage,
  UserMessage
} from "@earendil-works/pi-ai";
import { FOLDED_SNAPSHOT_STUB, foldSupersededContext } from "./fold";
import { ConversationContextState } from "./state";
import { estimateMessagesTokens } from "./token-count";
import { textOf } from "./prune";
import { assistant, manager, user } from "./context.test-support";
import {
  AUTO_APPROVE_PROPOSAL_SUBMITTED,
  PROPOSAL_SETTLEMENTS_HEADING,
  WRITE_APPROVAL_RESULTS_HEADING
} from "../../write-approval";

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function makeLongSnapshotUser(
  chapterNum: number,
  prompt: string,
  extraPrefix = ""
): UserMessage {
  const navFiller =
    `第 1 卷「启程」(vol-1)：第${chapterNum}章「风起」(ch-${chapterNum}) 卷内顺序=${chapterNum} 正文=空白。`.repeat(
      30
    );
  return user(
    [
      "【本轮长篇工作区上下文】",
      "长篇作品: 《沧海行》",
      `【长篇结构导航（本轮发送时快照；条目正文与最新内容请通过工具读取）】\n${navFiller}`,
      `【用户当前位置】\n阶段: 正文\n当前卷: 第 1 卷 (vol-1) / 第${chapterNum}章 (ch-${chapterNum})`,
      extraPrefix,
      "【用户消息与上传附件】",
      prompt
    ]
      .filter(Boolean)
      .join("\n"),
    chapterNum * 10
  );
}

function makeToolCallAssistant(
  calls: ToolCall[],
  timestamp = 20
): AssistantMessage {
  return {
    ...assistant("", "toolUse"),
    content: calls,
    timestamp
  };
}

function makeToolResult(
  toolCallId: string,
  toolName: string,
  text: string,
  isError = false,
  timestamp = 21
): ToolResultMessage {
  return {
    role: "toolResult",
    toolCallId,
    toolName,
    content: [{ type: "text", text }],
    isError,
    timestamp
  };
}

describe("Stage 0 event-driven context folding", () => {
  it("keeps only the latest workspace/long-navigation snapshot across 5 turns and preserves user prompts", () => {
    const messages: AgentMessage[] = [];
    for (let turn = 1; turn <= 5; turn += 1) {
      messages.push(
        makeLongSnapshotUser(turn, `请继续创作第${turn}章的核心冲突`),
        assistant(`已完成第${turn}章构思`, "stop")
      );
    }

    const result = foldSupersededContext(messages);
    expect(result.changed).toBe(true);
    expect(result.foldedSnapshots).toBe(4);

    // Turns 1-4 snapshots are folded, but user prompts remain intact
    for (let turn = 1; turn <= 4; turn += 1) {
      const msg = result.messages[(turn - 1) * 2] as UserMessage;
      const text = textOf(msg.content);
      expect(text).toContain(FOLDED_SNAPSHOT_STUB);
      expect(text).not.toContain("【长篇结构导航（本轮发送时快照");
      expect(text).toContain(`请继续创作第${turn}章的核心冲突`);
    }

    // Turn 5 (latest) snapshot is preserved verbatim
    const latest = result.messages[8] as UserMessage;
    const latestText = textOf(latest.content);
    expect(latestText).not.toContain(FOLDED_SNAPSHOT_STUB);
    expect(latestText).toContain("【长篇结构导航（本轮发送时快照");
    expect(latestText).toContain("第5章「风起」(ch-5)");
  });

  it("folds terminal rejected/conflict/superseded proposal prose while keeping call ID, target, summary and rejection reason", () => {
    const longDraftV1 = "第一章初稿内容。".repeat(200);
    const longDraftV2 = "第一章重写内容。".repeat(200);
    const rejectionReason =
      "节奏太慢，去掉开头的梦境描写，直接从码头冲突切入。";

    const messages: AgentMessage[] = [
      user("写第一章"),
      makeToolCallAssistant([
        {
          type: "toolCall",
          id: "call-edit-1",
          name: "edit",
          arguments: {
            id: "ch-1",
            document: "body",
            title: "第一章 风起",
            summary: "初稿：从梦境切入",
            content: longDraftV1
          }
        }
      ]),
      makeToolResult("call-edit-1", "edit", "已提交修改提案，等待用户审批。"),
      user(
        `${WRITE_APPROVAL_RESULTS_HEADING}\n- 《第一章 风起》（初稿：从梦境切入）：用户已拒绝，未写入。${rejectionReason}`
      ),
      makeToolCallAssistant([
        {
          type: "toolCall",
          id: "call-edit-2",
          name: "edit",
          arguments: {
            id: "ch-1",
            document: "body",
            title: "第一章 风起",
            summary: "重写：直接从码头冲突切入",
            content: longDraftV2
          }
        }
      ]),
      makeToolResult(
        "call-edit-2",
        "edit",
        `已提交提案。${AUTO_APPROVE_PROPOSAL_SUBMITTED}`
      ),
      assistant("已按要求重写第一章。")
    ];

    const result = foldSupersededContext(messages);
    expect(result.changed).toBe(true);
    expect(result.foldedProposals).toBe(1);

    const firstAssistant = result.messages[1] as AssistantMessage;
    const firstCall = firstAssistant.content[0] as ToolCall;
    expect(firstCall.id).toBe("call-edit-1");
    expect(firstCall.name).toBe("edit");
    expect(firstCall.arguments.id).toBe("ch-1");
    expect(firstCall.arguments.summary).toBe("初稿：从梦境切入");
    expect(String(firstCall.arguments.content)).toContain(
      "[已折叠正文内容：目标=第一章 风起"
    );
    expect(String(firstCall.arguments.content)).toContain(
      "最终状态=superseded"
    );

    // Rejection reason in approval feedback message is untouched
    expect(textOf((result.messages[3] as UserMessage).content)).toContain(
      rejectionReason
    );

    // Latest saved proposal (0 turns after) is NOT folded yet (< savedMinTurns=2)
    const secondAssistant = result.messages[4] as AssistantMessage;
    const secondCall = secondAssistant.content[0] as ToolCall;
    expect(secondCall.arguments.content).toBe(longDraftV2);
  });

  it("never folds proposals in pending or interrupted-recovery state (v2.0.2 guard)", () => {
    const longDraft = "待恢复审阅的正文内容。".repeat(200);
    const messages: AgentMessage[] = [
      user("写第二章"),
      makeToolCallAssistant([
        {
          type: "toolCall",
          id: "call-pending",
          name: "edit",
          arguments: {
            id: "ch-2",
            document: "body",
            title: "第二章 暗流",
            summary: "待审批提案",
            content: longDraft
          }
        },
        {
          type: "toolCall",
          id: "call-interrupted",
          name: "edit",
          arguments: {
            id: "ch-3",
            document: "body",
            title: "第三章 破局",
            summary: "中断待恢复提案",
            content: longDraft
          }
        }
      ]),
      makeToolResult("call-pending", "edit", "已提交修改提案，等待用户审批。"),
      makeToolResult("call-interrupted", "edit", "审阅中断待恢复。"),
      user("继续")
    ];

    const result = foldSupersededContext(messages, {
      proposalStatuses: {
        "call-pending": "pending",
        "call-interrupted": "interrupted"
      }
    });

    expect(result.foldedProposals).toBe(0);
    const assistantMsg = result.messages[1] as AssistantMessage;
    expect((assistantMsg.content[0] as ToolCall).arguments.content).toBe(
      longDraft
    );
    expect((assistantMsg.content[1] as ToolCall).arguments.content).toBe(
      longDraft
    );
  });

  it("preserves tool_call and tool_result ordering and pairing across concurrent batches", () => {
    const longBody = "并行写入的长正文。".repeat(200);
    const messages: AgentMessage[] = [
      user("同时修订两章"),
      makeToolCallAssistant([
        {
          type: "toolCall",
          id: "batch-a",
          name: "edit",
          arguments: {
            id: "ch-1",
            document: "body",
            title: "第一章",
            summary: "修订第一章",
            content: longBody
          }
        },
        {
          type: "toolCall",
          id: "batch-b",
          name: "edit",
          arguments: {
            id: "ch-2",
            document: "body",
            title: "第二章",
            summary: "修订第二章",
            content: longBody
          }
        }
      ]),
      makeToolResult("batch-a", "edit", "已提交修改提案，等待用户审批。"),
      makeToolResult("batch-b", "edit", "已提交修改提案，等待用户审批。"),
      user(
        `${WRITE_APPROVAL_RESULTS_HEADING}\n- 《第一章》（修订第一章）：用户已拒绝，未写入。\n- 《第二章》（修订第二章）：版本冲突，未写入。`
      )
    ];

    const result = foldSupersededContext(messages);
    expect(result.foldedProposals).toBe(2);

    const calls = (result.messages[1] as AssistantMessage).content.filter(
      (b): b is ToolCall => b.type === "toolCall"
    );
    const results = [
      result.messages[2] as ToolResultMessage,
      result.messages[3] as ToolResultMessage
    ];

    expect(calls.map((c) => c.id)).toEqual(["batch-a", "batch-b"]);
    expect(results.map((r) => r.toolCallId)).toEqual(["batch-a", "batch-b"]);
    expect(String(calls[0]!.arguments.content)).toContain("最终状态=rejected");
    expect(String(calls[1]!.arguments.content)).toContain("最终状态=conflict");
  });

  it("deduplicates repeated full reads of the same document while preserving the latest full read", () => {
    const oldBody = "旧版本正文内容。".repeat(200);
    const newBody = "新版本正文内容。".repeat(200);
    const messages: AgentMessage[] = [
      user("读取第一章"),
      makeToolCallAssistant([
        {
          type: "toolCall",
          id: "read-1",
          name: "read",
          arguments: { id: "ch-1", document: "body" }
        }
      ]),
      makeToolResult("read-1", "read", oldBody),
      assistant("读完了旧版本"),
      user("重新读取第一章"),
      makeToolCallAssistant([
        {
          type: "toolCall",
          id: "read-2",
          name: "read",
          arguments: { id: "ch-1", document: "body" }
        }
      ]),
      makeToolResult("read-2", "read", newBody),
      assistant("读完了新版本")
    ];

    const result = foldSupersededContext(messages);
    expect(result.changed).toBe(true);
    expect(result.foldedReads).toBe(1);
    expect(result.foldedReadToolCallIds).toEqual(["read-1"]);
    expect(textOf((result.messages[2] as ToolResultMessage).content)).toContain(
      "[已折叠历史全文读取：目标=ch-1/body"
    );
    expect(textOf((result.messages[6] as ToolResultMessage).content)).toBe(
      newBody
    );
  });

  it("never mutates deep-frozen input messages (immutability guarantee)", () => {
    const state = new ConversationContextState();
    const first = makeLongSnapshotUser(1, "第一轮要求");
    const second = makeLongSnapshotUser(2, "第二轮要求");
    const longDraft = "被拒绝的草稿正文。".repeat(200);
    const messages: AgentMessage[] = [
      first,
      makeToolCallAssistant([
        {
          type: "toolCall",
          id: "call-1",
          name: "edit",
          arguments: {
            id: "ch-1",
            title: "第一章",
            summary: "初稿",
            content: longDraft
          }
        }
      ]),
      makeToolResult("call-1", "edit", "等待用户审批"),
      user(
        `${PROPOSAL_SETTLEMENTS_HEADING}\n- 《第一章》（初稿）：用户已拒绝，未写入。`
      ),
      second
    ];
    deepFreeze(messages);

    const result = foldSupersededContext(messages, { state });
    expect(result.changed).toBe(true);
    expect(result.foldedSnapshots).toBe(1);
    expect(result.foldedProposals).toBe(1);
    expect(result.messages).not.toBe(messages);
    expect(textOf((messages[0] as UserMessage).content)).toContain(
      "【长篇结构导航（本轮发送时快照"
    );
  });

  it("folds immediately in RunContextManager.beforeRun even well below 50% pruneAt threshold", async () => {
    const snap1 = makeLongSnapshotUser(1, "写第一章");
    const snap2 = makeLongSnapshotUser(2, "写第二章");
    const { agent, guard } = manager([snap1, assistant("好")], {
      policy: {
        settings: { enabled: true, budgetTokens: 160_000 },
        task: "long",
        toolCompactors: {}
      }
    });
    guard.state.runtimeTurns.set(snap1, {
      rawContent: "写第一章",
      snapshot: true
    });
    guard.noteRunStart(snap2, "写第二章");
    await guard.beforeRun(snap2);

    const storedFirst = agent.state.messages.find(
      (m) => m.role === "user"
    ) as UserMessage;
    expect(textOf(storedFirst.content)).toContain(FOLDED_SNAPSHOT_STUB);
    expect(textOf(storedFirst.content)).toContain("写第一章");
    expect(textOf(storedFirst.content)).not.toContain("【长篇结构导航");
  });

  it("reduces input tokens by >=30% in a 10-chapter long-form writing + rejection replay", () => {
    const messages: AgentMessage[] = [];
    const tokensAtTurn5: { before: number; after: number } = {
      before: 0,
      after: 0
    };

    for (let chapter = 1; chapter <= 10; chapter += 1) {
      messages.push(makeLongSnapshotUser(chapter, `撰写第${chapter}章正文`));
      // Read previous chapter full text twice on chapters 2, 5, 8
      if (chapter === 2 || chapter === 5 || chapter === 8) {
        const readBody = `前文第1章完整正文。`.repeat(180);
        messages.push(
          makeToolCallAssistant([
            {
              type: "toolCall",
              id: `read-ch1-${chapter}`,
              name: "read",
              arguments: { id: "ch-1", document: "body" }
            }
          ]),
          makeToolResult(`read-ch1-${chapter}`, "read", readBody)
        );
      }
      // Simulate 3 rejected drafts on chapters 2, 4, 7
      if (chapter === 2 || chapter === 4 || chapter === 7) {
        const badDraft = `第${chapter}章退稿正文内容。`.repeat(220);
        messages.push(
          makeToolCallAssistant([
            {
              type: "toolCall",
              id: `edit-rej-${chapter}`,
              name: "edit",
              arguments: {
                id: `ch-${chapter}`,
                document: "body",
                title: `第${chapter}章`,
                summary: `第${chapter}章初稿`,
                content: badDraft
              }
            }
          ]),
          makeToolResult(`edit-rej-${chapter}`, "edit", "等待用户审批"),
          user(
            `${WRITE_APPROVAL_RESULTS_HEADING}\n- 《第${chapter}章》（第${chapter}章初稿）：用户已拒绝，未写入。请加强人物冲突。`
          )
        );
      }
      const acceptedDraft = `第${chapter}章定稿正文内容。`.repeat(220);
      messages.push(
        makeToolCallAssistant([
          {
            type: "toolCall",
            id: `edit-ok-${chapter}`,
            name: "edit",
            arguments: {
              id: `ch-${chapter}`,
              document: "body",
              title: `第${chapter}章`,
              summary: `第${chapter}章定稿`,
              content: acceptedDraft
            }
          }
        ]),
        makeToolResult(
          `edit-ok-${chapter}`,
          "edit",
          `已提交。${AUTO_APPROVE_PROPOSAL_SUBMITTED}`
        ),
        assistant(`第${chapter}章已完成。`)
      );

      if (chapter === 5) {
        tokensAtTurn5.before = estimateMessagesTokens(messages);
        tokensAtTurn5.after = estimateMessagesTokens(
          foldSupersededContext(messages).messages
        );
      }
    }

    const beforeTurn10 = estimateMessagesTokens(messages);
    const foldedTurn10 = foldSupersededContext(messages);
    const afterTurn10 = estimateMessagesTokens(foldedTurn10.messages);

    const drop5 =
      (tokensAtTurn5.before - tokensAtTurn5.after) / tokensAtTurn5.before;
    const drop10 = (beforeTurn10 - afterTurn10) / beforeTurn10;

    expect(drop5).toBeGreaterThanOrEqual(0.3);
    expect(drop10).toBeGreaterThanOrEqual(0.3);

    // Verify 0 dangling tool_results and 100% key memory retention
    const callIds = new Set<string>();
    for (const msg of foldedTurn10.messages) {
      if (msg.role === "assistant") {
        for (const block of msg.content) {
          if (block.type === "toolCall") callIds.add(block.id);
        }
      } else if (msg.role === "toolResult") {
        expect(callIds.has(msg.toolCallId)).toBe(true);
      }
    }
    const serialized = JSON.stringify(foldedTurn10.messages);
    expect(serialized).toContain("第10章「风起」(ch-10)");
    expect(serialized).toContain("请加强人物冲突。");
  });
});
