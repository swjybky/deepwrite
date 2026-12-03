import { afterEach, describe, expect, it, vi } from "vitest";
import { historyItemFor } from "./conversation-history";
import { MAX_STORED_CONVERSATIONS } from "./persistence-history";
import {
  useAgentConversation,
  type AgentConversationController,
  type AgentConversationPersistenceRecord
} from "../useAgentConversation";

const controllers: AgentConversationController[] = [];
afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose();
});

function makeRecord(
  sessionId: string,
  minute: number
): AgentConversationPersistenceRecord {
  const timestamp = `2026-12-01T00:${String(minute).padStart(2, "0")}:00.000Z`;
  return {
    sessionId,
    draft: "",
    approvalMode: "auto-approve",
    temperature: 0.7,
    createdAt: timestamp,
    updatedAt: timestamp,
    messages: [
      {
        id: `${sessionId}-user`,
        role: "user",
        content: `Hello from ${sessionId}`,
        createdAt: timestamp,
        status: "completed"
      }
    ]
  };
}

describe("storedConversations LRU and openConversation deduplication", () => {
  it("caps materialized stored conversations, preserves history items, and skips redundant flushes when clean", async () => {
    const records = new Map(
      Array.from({ length: 6 }, (_, index) => [
        `session-${index}`,
        makeRecord(`session-${index}`, index)
      ])
    );
    const loadHistoryRecord = vi.fn(async (sessionId: string) => {
      const record = records.get(sessionId);
      if (!record) throw new Error(`Missing ${sessionId}`);
      return record;
    });
    const flushPersistence = vi.fn(async () => {
      const changes = controller.capturePersistenceChanges();
      controller.acknowledgePersistenceChanges(changes.revision);
    });

    const controller = useAgentConversation({
      api: () => undefined,
      loadHistoryRecord,
      flushPersistence
    });
    controllers.push(controller);

    const initial = records.get("session-0")!;
    await controller.restorePersistenceHistory({
      activeSessionId: "session-0",
      items: [...records.values()].map((record) =>
        historyItemFor(record, "session-0")
      ),
      active: initial
    });

    // Clean initial switch needs zero flushes.
    expect(await controller.openConversation("session-1")).toBe(true);
    expect(flushPersistence).toHaveBeenCalledTimes(0);

    // Switching across all 6 sessions flushes at most once per dirty switch (not twice).
    for (let index = 2; index < 6; index += 1) {
      expect(await controller.openConversation(`session-${index}`)).toBe(true);
    }
    expect(flushPersistence).toHaveBeenCalledTimes(4);
    expect(controller.history.value).toHaveLength(6);

    // Reopening an evicted older session reloads cleanly from loadHistoryRecord.
    const callsBeforeReload = loadHistoryRecord.mock.calls.length;
    expect(await controller.openConversation("session-0")).toBe(true);
    expect(loadHistoryRecord.mock.calls.length).toBe(callsBeforeReload + 1);
    expect(controller.messages.value[0]?.content).toBe("Hello from session-0");
    expect(MAX_STORED_CONVERSATIONS).toBe(2);
  });

  it("flushes draft edits made while openConversation is awaiting loadHistoryRecord", async () => {
    let resolveLoad!: (record: AgentConversationPersistenceRecord) => void;
    const loadHistoryRecord = vi.fn(
      () =>
        new Promise<AgentConversationPersistenceRecord>((resolve) => {
          resolveLoad = resolve;
        })
    );
    const flushPersistence = vi.fn(async () => {
      const changes = controller.capturePersistenceChanges();
      controller.acknowledgePersistenceChanges(changes.revision);
    });

    const controller = useAgentConversation({
      api: () => undefined,
      loadHistoryRecord,
      flushPersistence
    });
    controllers.push(controller);

    const first = makeRecord("session-a", 1);
    const second = makeRecord("session-b", 2);
    await controller.restorePersistenceHistory({
      activeSessionId: "session-a",
      items: [
        historyItemFor(first, "session-a"),
        historyItemFor(second, "session-a")
      ],
      active: first
    });

    const opening = controller.openConversation("session-b");
    await vi.waitFor(() => expect(loadHistoryRecord).toHaveBeenCalledOnce());
    // Edit draft while the target session is loading.
    controller.draft.value = "unsaved note";
    resolveLoad(second);
    expect(await opening).toBe(true);
    expect(flushPersistence).toHaveBeenCalledTimes(1);
    expect(controller.sessionId.value).toBe("session-b");
  });
});
