import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope } from "vue";
import type {
  AntigravitySetupState,
  DeepWriteApi,
  ExternalAgentSelection
} from "@deepwrite/contracts/renderer";
import { useAntigravityPicker } from "../antigravityPickerContext";
import { useAntigravitySetup } from "../useAntigravitySetup";
import {
  useAgentConversation,
  type AgentConversationController,
  type AgentConversationPersistenceRecord,
  type UseAgentConversationOptions
} from "../useAgentConversation";
import { historyItemFor } from "./conversation-history";
import {
  createDeferredApi,
  longConversationContext
} from "../useAgentConversation.test-support";

const first: ExternalAgentSelection = {
  provider: "antigravity",
  model: "synthetic-first",
  thoughtLevel: "high"
};
const latest: ExternalAgentSelection = {
  provider: "antigravity",
  model: "synthetic-latest",
  thoughtLevel: "low"
};
const workKey = "antigravity-work:work-a";
const storage = new Map<string, string>();
const controllers: AgentConversationController[] = [];
const setItem = vi.fn((key: string, value: string) => storage.set(key, value));

beforeEach(() => {
  storage.clear();
  setItem.mockClear();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem,
      removeItem: (key: string) => storage.delete(key)
    }
  });
});

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose();
  vi.unstubAllGlobals();
});

function createController(
  workId?: string,
  options: Partial<UseAgentConversationOptions> = {}
) {
  const controller = useAgentConversation({
    api: () => undefined,
    ...(workId === undefined ? {} : { externalAgentWorkId: workId }),
    ...options
  });
  controllers.push(controller);
  return controller;
}

function sessionKey(controller: AgentConversationController) {
  return `antigravity-session:${controller.sessionId.value}`;
}

function record(sessionId: string): AgentConversationPersistenceRecord {
  const timestamp = "2026-11-28T00:00:00.000Z";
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
        content: "Earlier message",
        status: "completed",
        createdAt: timestamp
      }
    ]
  };
}

describe("Antigravity selection for new conversations", () => {
  it("inherits the work model and thought level into the new session without rewriting the work selection", () => {
    const controller = createController("work-a");
    controller.selectExternalAgent(first);
    const originalKey = sessionKey(controller);
    expect(storage.get(workKey)).toBe(JSON.stringify(first));
    setItem.mockClear();

    controller.newConversation();

    expect(sessionKey(controller)).not.toBe(originalKey);
    expect(controller.externalAgent.value).toEqual(first);
    expect(storage.get(sessionKey(controller))).toBe(JSON.stringify(first));
    expect(setItem).not.toHaveBeenCalledWith(workKey, expect.anything());
  });

  it("uses the latest explicit choice without changing an earlier session's selection", () => {
    const controller = createController("work-a");
    controller.selectExternalAgent(first);
    const originalKey = sessionKey(controller);
    controller.newConversation();
    controller.selectExternalAgent(latest);

    controller.newConversation();

    expect(controller.externalAgent.value).toEqual(latest);
    expect(storage.get(workKey)).toBe(JSON.stringify(latest));
    expect(storage.get(sessionKey(controller))).toBe(JSON.stringify(latest));
    expect(storage.get(originalKey)).toBe(JSON.stringify(first));
  });

  it("removes the current session and work selections when explicitly cleared", () => {
    const controller = createController("work-a");
    controller.selectExternalAgent(first);
    const oldKey = sessionKey(controller);
    expect(storage.has(workKey)).toBe(true);

    controller.selectExternalAgent(undefined);

    expect(controller.externalAgent.value).toBeUndefined();
    expect(storage.has(oldKey)).toBe(false);
    expect(storage.has(workKey)).toBe(false);
    controller.newConversation();
    expect(controller.externalAgent.value).toBeUndefined();
    expect(storage.has(sessionKey(controller))).toBe(false);
  });

  it("does not inherit when hydrating, switching back to, or opening history without its own selection", async () => {
    storage.set(workKey, JSON.stringify(first));
    const restored = record("restored");
    const remote = record("remote");
    const controller = createController("work-a", {
      loadHistoryRecord: async () => remote
    });
    expect(
      await controller.restorePersistenceHistory({
        activeSessionId: restored.sessionId,
        active: restored,
        items: [restored, remote].map((value) =>
          historyItemFor(value, restored.sessionId)
        )
      })
    ).toBe(true);
    expect(controller.externalAgent.value).toBeUndefined();

    controller.newConversation();
    expect(controller.externalAgent.value).toEqual(first);
    expect(controller.selectConversation(restored.sessionId)).toBe(true);
    expect(controller.externalAgent.value).toBeUndefined();
    expect(storage.has(sessionKey(controller))).toBe(false);
    expect(await controller.openConversation(remote.sessionId)).toBe(true);
    expect(controller.externalAgent.value).toBeUndefined();
    expect(storage.has(sessionKey(controller))).toBe(false);
  });

  it("clears the work selection through the picker even in a session without Antigravity", () => {
    storage.set(workKey, JSON.stringify(first));
    const controller = createController("work-a");
    const scope = effectScope();
    try {
      const picker = scope.run(() =>
        useAntigravityPicker(
          () => "work-a",
          () => controller,
          () => false
        )
      )!;
      expect(picker.selection.value).toBeUndefined();
      picker.clear();
      expect(storage.has(workKey)).toBe(false);
      controller.newConversation();
      expect(controller.externalAgent.value).toBeUndefined();
    } finally {
      scope.stop();
    }
  });

  it("blocks sending with Antigravity off without clearing the draft or the saved selection", async () => {
    const prompt = vi.fn();
    const controller = createController("work-a", {
      api: () => ({ session: { prompt } }) as unknown as DeepWriteApi,
      experimentalAntigravityEnabled: () => false
    });
    controller.selectExternalAgent(first);
    controller.draft.value = "Synthetic draft";

    await controller.sendMessage({
      id: "synthetic-draft",
      domain: "creation",
      workspaceId: "work-a",
      workspaceType: "short",
      title: "Synthetic draft",
      eyebrow: "",
      path: ["Synthetic draft"],
      format: "正文",
      content: ""
    });

    expect(prompt).not.toHaveBeenCalled();
    expect(controller.conversationError.value).toBe(
      "到 设置 → 实验性功能 打开，或改选其他模型。"
    );
    expect(controller.draft.value).toBe("Synthetic draft");
    expect(storage.get(sessionKey(controller))).toBe(JSON.stringify(first));
  });

  it("blocks sending a selection that the saved catalog no longer lists", async () => {
    const setup = {
      catalog: {
        fetchedAt: "2026-11-29T00:00:00.000Z",
        models: [{ id: "synthetic-other", name: "Other", thoughtLevels: [] }]
      }
    } as unknown as AntigravitySetupState;
    vi.stubGlobal("window", {
      localStorage: { getItem: () => null, setItem, removeItem: () => {} },
      deepwrite: {
        antigravity: {
          onSetupChanged: (
            listener: (state: AntigravitySetupState) => void
          ) => {
            listener(setup);
            return () => {};
          }
        }
      }
    });
    const scope = effectScope();
    scope.run(() => useAntigravitySetup());
    try {
      const prompt = vi.fn();
      const controller = createController("work-a", {
        api: () => ({ session: { prompt } }) as unknown as DeepWriteApi,
        experimentalAntigravityEnabled: () => true
      });
      controller.selectExternalAgent(first);
      controller.draft.value = "Synthetic draft";

      await controller.sendMessage({
        id: "synthetic-draft",
        domain: "creation",
        workspaceId: "work-a",
        workspaceType: "short",
        title: "Synthetic draft",
        eyebrow: "",
        path: ["Synthetic draft"],
        format: "正文",
        content: ""
      });

      expect(prompt).not.toHaveBeenCalled();
      expect(controller.conversationError.value).toBe(
        "所选模型不可用，请刷新后重选。"
      );
      expect(controller.draft.value).toBe("Synthetic draft");
    } finally {
      scope.stop();
    }
  });

  it("keeps long choices per session and per book and restores sending without changing the saved team mode", async () => {
    const deferred = createDeferredApi();
    const context = {
      ...longConversationContext(),
      agentsMd: "Follow the existing chapter outline."
    };
    const scope = `long:${context.bookId}`;
    let enabled = false;
    const controller = createController(scope, {
      api: () => deferred.api,
      experimentalAntigravityEnabled: () => enabled
    });
    controller.selectExternalAgent(first);
    const firstSession = sessionKey(controller);
    controller.newConversation();
    expect(controller.externalAgent.value).toEqual(first);
    controller.selectExternalAgent(latest);
    expect(storage.get(firstSession)).toBe(JSON.stringify(first));
    const unrelated = createController("long:longbook_unrelated");
    unrelated.newConversation();
    expect(unrelated.externalAgent.value).toBeUndefined();
    const shortWithLegacyId = createController(context.bookId);
    shortWithLegacyId.newConversation();
    expect(shortWithLegacyId.externalAgent.value).toBeUndefined();

    controller.selectAgentTeamMode("team");
    controller.draft.value = "Continue the current chapter";
    await controller.sendLongMessage(context);
    expect(deferred.prompts).toHaveLength(0);
    expect(controller.draft.value).toBe("Continue the current chapter");
    expect(controller.externalAgent.value).toEqual(latest);

    enabled = true;
    void controller.sendLongMessage(context);
    await vi.waitFor(() => expect(deferred.prompts).toHaveLength(1));
    expect(deferred.prompts[0]).toMatchObject({
      externalAgent: latest,
      agentTeamMode: "normal",
      workspaceContext: { longWorkspace: context }
    });
    expect(deferred.prompts[0]).not.toHaveProperty("modelId");
    expect(controller.agentTeamMode.value).toBe("team");
  });

  it("restores a long draft if Main reports that Antigravity was disabled during send", async () => {
    const deferred = createDeferredApi();
    const context = longConversationContext();
    const controller = createController(`long:${context.bookId}`, {
      api: () => deferred.api,
      experimentalAntigravityEnabled: () => true
    });
    controller.selectExternalAgent(first);
    controller.draft.value = "Draft kept on rejection";
    const sent = controller.sendLongMessage(context);
    await vi.waitFor(() => expect(deferred.prompts).toHaveLength(1));
    deferred.rejectPrompt(
      0,
      Object.assign(new Error("Antigravity is off"), {
        code: "antigravity.disabled"
      })
    );
    await sent;
    expect(controller.draft.value).toBe("Draft kept on rejection");
    expect(controller.externalAgent.value).toEqual(first);
  });

  it("does not inherit a different work's selection", () => {
    storage.set(workKey, JSON.stringify(first));
    const controller = createController("work-b");

    controller.newConversation();

    expect(controller.externalAgent.value).toBeUndefined();
    expect(storage.has(sessionKey(controller))).toBe(false);
  });

  it("only persists the session selection when there is no work ID", () => {
    storage.set(workKey, JSON.stringify(first));
    const controller = createController();
    controller.selectExternalAgent(latest);
    const originalKey = sessionKey(controller);

    expect(storage.get(originalKey)).toBe(JSON.stringify(latest));
    expect(storage.get(workKey)).toBe(JSON.stringify(first));
    expect(storage.size).toBe(2);
    controller.newConversation();
    expect(controller.externalAgent.value).toBeUndefined();
    expect(storage.has(sessionKey(controller))).toBe(false);
    expect(storage.get(originalKey)).toBe(JSON.stringify(latest));
  });
});
