import { expect, it } from "vitest";
import { ref } from "vue";
import { stageChatDrafts, takeChatDraft } from "./chatDraftTransfer";

it("hands off unsent chats once per mode without transferring unrelated drafts", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key)
  };
  const source = (text: string) => ({ messages: ref([]), draft: ref(text) });
  const key = "chat-assistant:normal";
  stageChatDrafts(
    new Map([
      [key, source("draft")],
      ["general", source("private")]
    ]),
    storage
  );
  expect(values.size).toBe(1);
  const next = source("");
  takeChatDraft("chat-assistant:roleplay:1", next, storage);
  expect(next.draft.value).toBe("");
  takeChatDraft(key, next, storage);
  expect(next.draft.value).toBe("draft");
  expect(values.size).toBe(0);
});
