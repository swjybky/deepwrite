import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope } from "vue";
import type {
  AntigravitySetupState,
  DeepWriteApi,
  ExternalAgentSelection,
  OfficialAgentConfigState
} from "@deepwrite/contracts/renderer";
import { useAntigravityPicker } from "../antigravityPickerContext";
import {
  OFFICIAL_AGENT_MODEL_GROUP,
  officialAgentOptionId,
  useOfficialAgentPicker
} from "../officialAgentPickerContext";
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
  createScriptWorkspaceDocuments,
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

describe("Default agent for new works", () => {
  const codex: ExternalAgentSelection = { provider: "codex", model: "gpt" };

  it("starts a new work on the default and keeps it after the default changes", () => {
    const controller = createController("work-a");
    controller.startOnDefaultExternalAgent(codex);
    expect(controller.externalAgent.value).toEqual(codex);
    controller.newConversation();
    expect(controller.externalAgent.value).toEqual(codex);

    const reopened = createController("work-a");
    reopened.startOnDefaultExternalAgent(first);
    expect(reopened.externalAgent.value).toEqual(codex);
  });

  it("keeps an explicit return to a custom model after reopening", () => {
    const controller = createController("work-a");
    controller.startOnDefaultExternalAgent(codex);
    controller.selectExternalAgent(undefined);

    const reopened = createController("work-a");
    reopened.startOnDefaultExternalAgent(codex);
    expect(reopened.externalAgent.value).toBeUndefined();
  });

  it("leaves works with history and non-work conversations unchanged", async () => {
    const restored = record("restored");
    const controller = createController("work-a");
    await controller.restorePersistenceHistory({
      activeSessionId: restored.sessionId,
      active: restored,
      items: [historyItemFor(restored, restored.sessionId)]
    });
    controller.startOnDefaultExternalAgent(codex);
    expect(controller.externalAgent.value).toBeUndefined();
    expect(storage.has(workKey)).toBe(false);

    const library = createController();
    library.startOnDefaultExternalAgent(codex);
    expect(library.externalAgent.value).toBeUndefined();
  });
});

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

  it("clears the current session and remembers the work's return to a custom model", () => {
    const controller = createController("work-a");
    controller.selectExternalAgent(first);
    const oldKey = sessionKey(controller);
    expect(storage.has(workKey)).toBe(true);

    controller.selectExternalAgent(undefined);

    expect(controller.externalAgent.value).toBeUndefined();
    expect(storage.has(oldKey)).toBe(false);
    expect(storage.get(workKey)).toBe("null");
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
      expect(storage.get(workKey)).toBe("null");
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
    expect(controller.conversationError.value).toMatch(
      /Antigravity 已关闭.*设置 → 外部提供商 → Antigravity/u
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
      agentTeamMode: "team",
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

  it("sends the selected Antigravity model for script workspaces without a DeepWrite modelId", async () => {
    const deferred = createDeferredApi();
    const scriptDocuments = createScriptWorkspaceDocuments();
    const activeDocument = scriptDocuments.find(
      (candidate) => candidate.draftFileKind === "body"
    )!;
    const controller = createController(activeDocument.workspaceId!, {
      api: () => deferred.api,
      experimentalAntigravityEnabled: () => true
    });
    controller.selectExternalAgent(first);
    controller.draft.value = "继续写第二场";
    void controller.sendMessage(activeDocument, scriptDocuments);
    await vi.waitFor(() => expect(deferred.prompts).toHaveLength(1));
    expect(deferred.prompts[0]).toMatchObject({
      externalAgent: first,
      workspaceContext: {
        scriptWorkspace: expect.objectContaining({
          id: activeDocument.workspaceId
        })
      }
    });
    expect(deferred.prompts[0]).not.toHaveProperty("modelId");
  });

  it("sends the selected external agent for WeMedia workspaces without a DeepWrite modelId", async () => {
    const deferred = createDeferredApi();
    const wemediaSnapshot = {
      id: "book_wemedia_ext",
      title: "自媒体专栏",
      genre: "观点评论" as const,
      projectRevision: 1,
      activeStageId: "body" as const,
      agentsMd: "",
      existingImagePaths: [],
      stages: [
        {
          id: "topic" as const,
          title: "选题",
          role: "topic" as const,
          description: "明确核心观点",
          enabled: true as const,
          builtin: true,
          revision: "v1:0:00000000",
          characterCount: 0
        },
        {
          id: "outline" as const,
          title: "提纲",
          role: "outline" as const,
          description: "组织文章结构",
          enabled: true as const,
          builtin: true,
          revision: "v1:0:00000000",
          characterCount: 0
        },
        {
          id: "body" as const,
          title: "正文",
          role: "body" as const,
          description: "撰写正文内容",
          enabled: true as const,
          builtin: true,
          revision: "v1:0:00000000",
          characterCount: 0
        }
      ]
    };
    deferred.api.catalog.readWeMediaWorkspace = vi.fn(
      async () => wemediaSnapshot
    );
    const activeDocument = {
      id: "book_wemedia_ext:body",
      domain: "creation" as const,
      workspaceType: "wemedia" as const,
      workspaceId: wemediaSnapshot.id,
      workspaceTitle: wemediaSnapshot.title,
      catalogDocumentId: "body",
      stageId: "body" as const,
      title: "正文",
      eyebrow: "自媒体",
      path: [wemediaSnapshot.title, "正文"],
      content: ""
    };
    const controller = createController(wemediaSnapshot.id, {
      api: () => deferred.api,
      experimentalAntigravityEnabled: () => true
    });
    controller.selectExternalAgent(first);
    controller.draft.value = "帮我润色开头";
    void controller.sendMessage(activeDocument, [activeDocument]);
    await vi.waitFor(() => expect(deferred.prompts).toHaveLength(1));
    expect(deferred.prompts[0]).toMatchObject({
      externalAgent: first,
      workspaceContext: {
        wemediaWorkspace: expect.objectContaining({
          id: wemediaSnapshot.id,
          activeStageId: "body"
        })
      }
    });
    expect(deferred.prompts[0]).not.toHaveProperty("modelId");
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

  it("persists and inherits official-agent selections alongside antigravity without cross-contamination", () => {
    const cloudSelection: ExternalAgentSelection = {
      provider: "official-agent",
      model: "claude-opus-cloud",
      thoughtLevel: "high"
    };
    const controller = createController("work-a");
    controller.selectExternalAgent(cloudSelection);
    expect(controller.externalAgent.value).toEqual(cloudSelection);
    expect(storage.get(workKey)).toBe(JSON.stringify(cloudSelection));

    controller.newConversation();
    expect(controller.externalAgent.value).toEqual(cloudSelection);
    expect(storage.get(sessionKey(controller))).toBe(
      JSON.stringify(cloudSelection)
    );
  });

  it("supports officialAgentPickerContext model filtering, thought switching, background sync, and coexistence with local Antigravity", async () => {
    const cloudState: OfficialAgentConfigState = {
      hasSiteApiKey: true,
      keyName: "team-key",
      modelQuota: {
        currency: "CNY",
        status: "active",
        unlimited: false,
        total: "100",
        used: "12",
        remaining: "88"
      },
      wallet: {
        currency: "USD",
        status: "active",
        totalCredited: "10",
        used: "1",
        reserved: "0",
        available: "9",
        debt: "0",
        lastSelectedHostId: "ah_hk01"
      },
      transferPolicy: {
        enabled: true,
        cnyPerUsd: "7.2",
        cnyPerUsdMicros: 7_200_000,
        minTransferCny: "1",
        maxTransferCny: "10000",
        minStartBalanceUsd: "0.01"
      },
      hosts: [
        {
          id: "ah_hk01",
          name: "香港节点 01",
          region: "HK",
          description: "低延迟节点",
          publicWsUrl: "wss://hk01.example.test/v1/ws",
          healthStatus: "online",
          maintenanceMode: false,
          selectable: true,
          activeRuns: 1,
          maxConcurrentRuns: 10,
          queuedRuns: 0,
          maxQueueSize: 50,
          maxTenantConcurrentRuns: 2,
          queueTimeoutSeconds: 300,
          maxProjectsPerUser: 5,
          models: [
            {
              id: "cloud-gemini",
              name: "Cloud Gemini Pro",
              thoughtLevels: [
                { id: "low", name: "Low" },
                { id: "high", name: "High" }
              ],
              defaultThoughtLevel: "high"
            },
            {
              id: "cloud-disabled",
              name: "Cloud Disabled",
              thoughtLevels: []
            }
          ]
        }
      ],
      selectedHostId: "ah_hk01",
      workHostBindings: {},
      models: [
        {
          id: "cloud-gemini",
          name: "Cloud Gemini Pro",
          pricingUsdPerMillion: {
            input: "1.25",
            output: "10",
            cacheRead: "0.3",
            cacheWrite: "0.6"
          },
          thoughtLevels: [
            { id: "low", name: "Low" },
            { id: "high", name: "High" }
          ],
          defaultThoughtLevel: "high"
        },
        {
          id: "cloud-disabled",
          name: "Cloud Disabled",
          thoughtLevels: []
        }
      ],
      disabledModelIds: ["cloud-disabled"],
      overviewFetchedAt: "2026-12-01T00:00:00.000Z",
      connectionStatus: "connected",
      latencyMs: 24
    };
    const syncWork = vi.fn(async () => ({
      workId: "work-a",
      treeHash: "a".repeat(64),
      status: "up_to_date" as const,
      uploadedBlobs: 0,
      dirtyPaths: []
    }));
    const refresh = vi.fn(async () => cloudState);
    const getState = vi.fn(async () => cloudState);
    let onStateChangedListener:
      ((state: OfficialAgentConfigState) => void) | undefined;

    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem,
        removeItem: (key: string) => storage.delete(key)
      },
      deepwrite: {
        officialAgent: {
          getState,
          refresh,
          syncWork,
          onStateChanged: (
            listener: (state: OfficialAgentConfigState) => void
          ) => {
            onStateChangedListener = listener;
            return () => {
              onStateChangedListener = undefined;
            };
          }
        }
      }
    });

    const controller = createController("work-a");
    const scope = effectScope();
    try {
      const antigravityPicker = scope.run(() =>
        useAntigravityPicker(
          () => "work-a",
          () => controller,
          () => false
        )
      )!;
      const officialPicker = scope.run(() =>
        useOfficialAgentPicker(
          () => "work-a",
          () => controller,
          () => "short"
        )
      )!;

      await vi.waitFor(() => expect(officialPicker.enabled.value).toBe(true));
      expect(officialPicker.modelOptions.value).toEqual([
        {
          value: officialAgentOptionId("cloud-gemini"),
          label: "Cloud Gemini Pro",
          prices: { usd: cloudState.models[0]?.pricingUsdPerMillion },
          group: OFFICIAL_AGENT_MODEL_GROUP
        }
      ]);
      expect(syncWork).not.toHaveBeenCalled();

      officialPicker.select(officialAgentOptionId("cloud-gemini"));
      expect(controller.externalAgent.value).toEqual({
        provider: "official-agent",
        model: "cloud-gemini"
      });
      expect(officialPicker.selection.value).toEqual({
        provider: "official-agent",
        model: "cloud-gemini"
      });
      expect(antigravityPicker.selection.value).toBeUndefined();
      expect(officialPicker.thoughtLevel.value).toBe("high");
      expect(officialPicker.thoughtOptions.value.map((o) => o.value)).toEqual([
        "low",
        "high"
      ]);
      await vi.waitFor(() =>
        expect(syncWork).toHaveBeenCalledWith("work-a", "short")
      );

      officialPicker.selectThought("low");
      expect(controller.externalAgent.value).toEqual({
        provider: "official-agent",
        model: "cloud-gemini",
        thoughtLevel: "low"
      });
      expect(officialPicker.thoughtLevel.value).toBe("low");

      // Clearing Antigravity picker must not wipe an active official-agent selection.
      antigravityPicker.clear();
      expect(controller.externalAgent.value).toEqual({
        provider: "official-agent",
        model: "cloud-gemini",
        thoughtLevel: "low"
      });

      // State push disabling the selected model flags modelMissing.
      onStateChangedListener?.({
        ...cloudState,
        disabledModelIds: ["cloud-gemini", "cloud-disabled"]
      });
      expect(officialPicker.modelMissing.value).toBe(true);

      officialPicker.clear();
      expect(controller.externalAgent.value).toBeUndefined();
    } finally {
      scope.stop();
    }
  });

  it("persists externalAgent as SSOT inside conversation records and restores it even without localStorage", async () => {
    const controller = createController("work-a");
    controller.selectExternalAgent(first);
    controller.messages.value.push({
      id: "u1",
      role: "user",
      content: "hello",
      createdAt: "2026-12-07T00:00:00.000Z",
      status: "completed"
    });
    const snapshot = controller.capturePersistenceSnapshot();
    expect(snapshot.conversations[0]?.externalAgent).toEqual(first);

    // Wipe localStorage completely and restore in a fresh controller (cold start).
    storage.clear();
    const restored = createController("work-a");
    expect(await restored.restorePersistenceSnapshot(snapshot)).toBe(true);
    expect(restored.externalAgent.value).toEqual(first);

    // Explicitly persisted `externalAgent: null` overrides a stale localStorage entry.
    const baseRecord: AgentConversationPersistenceRecord = {
      ...record("base-session"),
      externalAgent: null
    };
    storage.set("antigravity-session:base-session", JSON.stringify(first));
    const switched = createController("work-a", {
      loadHistoryRecord: async () => baseRecord
    });
    expect(await switched.openConversation("base-session")).toBe(true);
    expect(switched.externalAgent.value).toBeUndefined();
  });

  it("fails closed instead of silently falling back to base defaultModelId when context does not support Antigravity", async () => {
    const prompt = vi.fn();
    const controller = createController("work-a", {
      api: () => ({ session: { prompt } }) as unknown as DeepWriteApi,
      experimentalAntigravityEnabled: () => true
    });
    controller.selectExternalAgent(first);
    controller.draft.value = "Should not fall back to base default model";

    // Library document is unsupported by Antigravity: must fail closed.
    await controller.sendMessage({
      id: "entry-1",
      domain: "material",
      workspaceId: "lib-1",
      title: "Material entry",
      eyebrow: "",
      path: ["Material entry"],
      content: ""
    });

    expect(prompt).not.toHaveBeenCalled();
    expect(controller.conversationError.value).toContain(
      "未自动切换到默认模型"
    );
    expect(controller.draft.value).toBe(
      "Should not fall back to base default model"
    );
  });
});
