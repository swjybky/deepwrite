import { stageChatDrafts } from "./chatDraftTransfer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { useChatAssistantMode } from "./useChatAssistantMode";
import type { AgentConversationController } from "../../composables/useAgentConversation";
afterEach(() => vi.unstubAllGlobals());
const settle = () => new Promise((resolve) => setTimeout(resolve));
describe("roleplay chat selection", () => {
  it("runs the selected role's profile, isolates controllers and restores the role", async () => {
    const saved = [
      { id: "a", name: "守望者", systemPrompt: "你是守望者。" },
      { id: "b", name: "旅人", systemPrompt: "你是旅人。" }
    ];
    const storage = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        removeItem: (key: string) => storage.delete(key),
        setItem: (key: string, value: string) => storage.set(key, value)
      },
      deepwrite: {
        extrasAgents: {
          profiles: {
            list: vi.fn(async (agentId: string) => ({
              agentId,
              profiles: agentId === "chat-roleplay" ? saved : []
            })),
            save: vi.fn(async (value) => value)
          }
        }
      }
    });
    const busy = ref(false);
    const send = vi.fn(async () => undefined);
    const conversationForKey = vi.fn(
      () =>
        ({
          isBusy: busy,
          messages: ref([]),
          draft: ref(""),
          sendAssistantMessage: send
        }) as unknown as AgentConversationController
    );
    const options = {
      conversationForKey,
      catalogSnapshot: ref(null),
      longBooks: ref([])
    };
    stageChatDrafts(
      new Map([
        [
          "chat-assistant:roleplay:b",
          { messages: ref([]), draft: ref("role B draft") }
        ]
      ])
    );
    const mode = useChatAssistantMode(options);
    await settle();
    expect(mode.selectRole("a")).toBe(true);
    expect(mode.controller.value.draft.value).toBe("");
    expect(conversationForKey).toHaveBeenLastCalledWith(
      "chat-assistant:roleplay:a",
      "assistant-chat:roleplay:a"
    );
    // Roleplay never searches the web, even when the toggle is on.
    await mode.sendAssistantMessage(true);
    expect(send).toHaveBeenLastCalledWith(
      {
        agentId: "chat-roleplay",
        profileId: "a",
        input: {}
      },
      []
    );
    busy.value = true;
    expect(mode.selectRole("b")).toBe(false);
    expect(mode.setMode("normal")).toBe(false);
    busy.value = false;
    mode.selectRole("b");
    expect(mode.controller.value.draft.value).toBe("role B draft");
    expect(conversationForKey).toHaveBeenLastCalledWith(
      "chat-assistant:roleplay:b",
      "assistant-chat:roleplay:b"
    );
    const restored = useChatAssistantMode(options);
    expect(restored.controller.value.draft.value).toBe("");
    await settle();
    expect(restored.chatTask.value).toEqual({
      agentId: "chat-roleplay",
      profileId: "b",
      input: {}
    });
    restored.setMode("normal");
    expect(conversationForKey).toHaveBeenLastCalledWith(
      "chat-assistant:normal",
      "assistant-chat:normal"
    );
    await restored.sendAssistantMessage(true);
    expect(send).toHaveBeenLastCalledWith(
      {
        agentId: "chat-normal",
        profileId: "default",
        input: { webSearchEnabled: true }
      },
      []
    );
  });
});
