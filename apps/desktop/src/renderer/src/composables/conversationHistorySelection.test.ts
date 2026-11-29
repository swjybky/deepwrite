import { afterEach, expect, it, vi } from "vitest";
import { createConversationHistorySelection } from "./conversationHistorySelection";
import { historyItemFor } from "./agent-conversation/conversation-history";
import {
  useAgentConversation,
  type AgentConversationController,
  type AgentConversationPersistenceRecord
} from "./useAgentConversation";

const controllers: AgentConversationController[] = [];
afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose();
});

function record(sessionId: string): AgentConversationPersistenceRecord {
  const updatedAt = "2026-11-28T01:00:00.000Z";
  return {
    sessionId,
    draft: "",
    approvalMode: "auto-approve",
    temperature: 0.7,
    createdAt: updatedAt,
    updatedAt,
    messages: [
      {
        id: `${sessionId}-user`,
        role: "user",
        content: `${sessionId} content`,
        createdAt: updatedAt,
        status: "completed"
      }
    ]
  };
}

async function restoredController(
  load: (id: string) => Promise<AgentConversationPersistenceRecord>
) {
  const controller = useAgentConversation({
    api: () => undefined,
    loadHistoryRecord: load
  });
  controllers.push(controller);
  const current = record("current");
  const earlier = record("earlier");
  await controller.restorePersistenceHistory({
    activeSessionId: "current",
    items: [
      historyItemFor(current, "current"),
      historyItemFor(earlier, "current")
    ],
    active: current
  });
  return controller;
}

it("opens a history entry whose messages have not been loaded since startup", async () => {
  const load = vi.fn(async (id: string) => record(id));
  const controller = await restoredController(load);
  const warning = vi.fn();
  const selected = vi.fn();
  const select = createConversationHistorySelection({
    prepare: () => true,
    current: () => controller,
    warning,
    busyMessage: "busy",
    unavailableMessage: "unavailable",
    selected
  });

  select("earlier");
  await vi.waitFor(() => expect(selected).toHaveBeenCalledOnce());

  expect(load).toHaveBeenCalledExactlyOnceWith("earlier");
  expect(controller.sessionId.value).toBe("earlier");
  expect(controller.messages.value[0]!.content).toBe("earlier content");
  expect(warning).not.toHaveBeenCalled();
});

it("warns instead of silently keeping the old conversation when loading fails", async () => {
  const controller = await restoredController(async () => {
    throw new Error("read failed");
  });
  const warning = vi.fn();
  const select = createConversationHistorySelection({
    prepare: () => true,
    current: () => controller,
    warning,
    busyMessage: "busy",
    unavailableMessage: "unavailable"
  });

  select("earlier");
  await vi.waitFor(() => expect(warning).toHaveBeenCalledOnce());

  expect(controller.sessionId.value).toBe("current");
  expect(controller.messages.value[0]!.content).toBe("current content");
});
