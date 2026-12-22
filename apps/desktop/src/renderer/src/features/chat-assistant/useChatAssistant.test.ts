import { describe, expect, it } from "vitest";
import { useChatAssistant } from "./useChatAssistant";

describe("useChatAssistant", () => {
  it("hands over a question once and remembers the one it replaces", () => {
    const assistant = useChatAssistant({
      ensureModelSettingsLoaded: async () => undefined
    });
    const attachment = { name: "榜单.md", content: "# 榜单" };
    assistant.open();
    expect(assistant.seed.value).toBeNull();

    assistant.open({ prompt: "第一问", attachment });
    expect(assistant.active.value).toBe(true);
    expect(assistant.seed.value).toEqual({
      prompt: "第一问",
      attachment,
      previousPrompt: ""
    });
    assistant.clearSeed();
    assistant.minimize();
    assistant.open();
    expect(assistant.seed.value).toBeNull();
    assistant.open({ prompt: "第二问", attachment });
    expect(assistant.seed.value?.previousPrompt).toBe("第一问");
  });
});
