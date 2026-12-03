import { afterEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { toRaw } from "vue";
import type { ChatMessage } from "../types/conversation";
import { useConversationStore } from "../stores/conversationStore";
import { useAgentConversation } from "./useAgentConversation";
import { createEditProposal } from "./useAgentConversation.test-support";

function chapterMessages(): ChatMessage[] {
  return Array.from({ length: 15 }, (_, chapter) => ({
    id: `chapter-message-${chapter}`,
    role: "assistant" as const,
    content: `第 ${chapter + 1} 章已保存。`,
    createdAt: "2026-09-07T00:00:00.000Z",
    editProposals: [
      createEditProposal({
        id: `chapter-proposal-${chapter}`,
        status: "accepted",
        stageId: "draft",
        hunks: [
          {
            oldStart: 1,
            oldLines: 0,
            newStart: 1,
            newLines: 120,
            lines: Array.from({ length: 120 }, (_, line) => ({
              type: "addition" as const,
              text: "用于输入性能回归的虚构章节正文。",
              newLineNumber: line + 1
            }))
          }
        ]
      })
    ]
  }));
}

afterEach(() => {
  vi.useRealTimers();
});

describe("conversation draft input performance", () => {
  it("does not visit old messages or diff lines when typing and deleting", () => {
    const onPersistenceChange = vi.fn();
    const controller = useAgentConversation({
      api: () => undefined,
      initialMessages: chapterMessages(),
      onPersistenceChange
    });
    try {
      const originalHistory = controller.history.value;
      const readDiff = vi.fn();
      const readMessage = vi.fn();
      for (const message of controller.messages.value) {
        const rawMessage = toRaw(message);
        const content = rawMessage.content;
        Object.defineProperty(rawMessage, "content", {
          enumerable: true,
          configurable: true,
          get() {
            readMessage();
            return content;
          }
        });
        for (const line of message.editProposals![0]!.hunks[0]!.lines) {
          const rawLine = toRaw(line);
          const text = rawLine.text;
          Object.defineProperty(rawLine, "text", {
            enumerable: true,
            configurable: true,
            get() {
              readDiff();
              return text;
            }
          });
        }
      }

      for (const draft of ["继", "继续", "继续写", "继续", ""]) {
        controller.draft.value = draft;
        const history = controller.history.value;
        expect(history[0]?.preview).toBe(originalHistory[0]?.preview);
        expect(history[0]?.messageCount).toBe(15);
      }

      expect(readDiff.mock.calls.length).toBe(0);
      expect(readMessage.mock.calls.length).toBe(0);
      expect(onPersistenceChange).toHaveBeenCalledTimes(5);
      expect(controller.history.value[0]!.updatedAt).not.toBe(
        originalHistory[0]!.updatedAt
      );

      const snapshot = controller.capturePersistenceSnapshot();
      expect(readDiff).toHaveBeenCalled();
      expect(snapshot.conversations[0]?.draft).toBe("");
      expect(snapshot.conversations[0]?.messages[0]?.editProposals).toEqual(
        chapterMessages()[0]?.editProposals
      );
    } finally {
      controller.dispose();
    }
  });

  it("still observes nested edits and stops both observers on disposal", () => {
    const onPersistenceChange = vi.fn();
    const controller = useAgentConversation({
      api: () => undefined,
      initialMessages: chapterMessages().slice(0, 1),
      onPersistenceChange
    });
    try {
      const message = controller.messages.value[0]!;
      const proposal = message.editProposals![0]!;
      proposal.hunks[0]!.lines[0]!.text = "修订后的虚构正文";
      proposal.status = "rejected";
      message.content = "章节修订完成";
      controller.temperature.value = 0.4;
      controller.draft.value = "继续";
      expect(onPersistenceChange).toHaveBeenCalledTimes(5);
      const snapshot =
        controller.capturePersistenceSnapshot().conversations[0]!;
      expect(snapshot).toMatchObject({
        draft: "继续",
        temperature: 0.4
      });
      expect(snapshot.messages[0]?.content).toBe("章节修订完成");
      const savedProposal = snapshot.messages[0]!.editProposals![0]!;
      expect(savedProposal.status).toBe("rejected");
      expect(savedProposal.hunks[0]!.lines[0]!.text).toBe("修订后的虚构正文");
    } finally {
      controller.dispose();
    }
    onPersistenceChange.mockClear();
    controller.draft.value = "关闭后的草稿";
    controller.messages.value[0]!.content = "关闭后的内容";
    expect(onPersistenceChange).not.toHaveBeenCalled();
  });

  it("debounces draft and message changes together and saves the latest state", async () => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    const store = useConversationStore();
    const save = vi.fn(async () => undefined);
    store.configurePersistenceAdapter(
      { load: async () => undefined, save },
      { debounceMs: 180 }
    );
    const controller = useAgentConversation({
      api: () => undefined,
      initialMessages: chapterMessages().slice(0, 1),
      onPersistenceChange: () =>
        store.schedulePersistenceFactory(
          "test:input",
          controller.capturePersistenceSnapshot
        )
    });
    try {
      controller.draft.value = "继续";
      await vi.advanceTimersByTimeAsync(100);
      controller.messages.value[0]!.editProposals![0]!.status = "rejected";
      controller.draft.value = "继续写下一章";
      await vi.advanceTimersByTimeAsync(179);
      expect(save).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await store.flushPersistence();
      expect(save).toHaveBeenCalledExactlyOnceWith(
        "test:input",
        expect.objectContaining({
          conversations: [
            expect.objectContaining({
              draft: "继续写下一章",
              messages: [
                expect.objectContaining({
                  editProposals: [
                    expect.objectContaining({ status: "rejected" })
                  ]
                })
              ]
            })
          ]
        })
      );
    } finally {
      controller.dispose();
      await store.dispose();
      store.$dispose();
    }
  });

  it("keeps conversation history stable during streaming tail updates and updates timestamp on completion", () => {
    const baseTime = "2026-09-07T00:00:00.000Z";
    const storedConversations = Array.from({ length: 30 }, (_, index) => ({
      sessionId: `old-session-${index}`,
      messages: [
        {
          id: `u-${index}`,
          role: "user" as const,
          content: `历史问题 ${index}`,
          createdAt: baseTime
        }
      ],
      draft: "",
      approvalMode: "auto-approve" as const,
      createdAt: baseTime,
      updatedAt: new Date(Date.parse(baseTime) + index * 60_000).toISOString(),
      temperature: 0.7
    }));
    const controller = useAgentConversation({
      api: () => undefined,
      initialPersistenceSnapshot: {
        version: 1,
        activeSessionId: "active-session",
        conversations: [
          ...storedConversations,
          {
            sessionId: "active-session",
            messages: [
              {
                id: "u-active",
                role: "user" as const,
                content: "流式性能测试",
                createdAt: baseTime
              },
              {
                id: "a-active",
                role: "assistant" as const,
                status: "streaming" as const,
                content: "足够长的前缀文本用于填满七十六字预览窗口。".repeat(4),
                createdAt: baseTime
              }
            ],
            draft: "",
            approvalMode: "auto-approve" as const,
            createdAt: baseTime,
            updatedAt: "2026-09-08T00:00:00.000Z",
            temperature: 0.7
          }
        ]
      }
    });
    try {
      const initialHistory = controller.history.value;
      expect(initialHistory[0]?.sessionId).toBe("active-session");
      const dateParseSpy = vi.spyOn(Date, "parse");
      const activeMessage = controller.messages.value.at(-1)!;

      for (let i = 0; i < 40; i += 1) {
        activeMessage.content += "继续输出长篇正文内容。";
        expect(controller.history.value).toBe(initialHistory);
      }
      expect(dateParseSpy).not.toHaveBeenCalled();

      activeMessage.status = "completed";
      const completedHistory = controller.history.value;
      expect(completedHistory).not.toBe(initialHistory);
      expect(completedHistory[0]?.sessionId).toBe("active-session");
      expect(completedHistory[0]?.updatedAt).not.toBe(
        initialHistory[0]?.updatedAt
      );
      expect(dateParseSpy).toHaveBeenCalledTimes(1);
      dateParseSpy.mockRestore();
    } finally {
      controller.dispose();
    }
  });
});
