import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CommandEnvelopeSchema,
  createEnvelope,
  type CommandEnvelope,
  type CommandResult,
  type OfficialAgentConfigState,
  type OfficialAgentModel,
  type OfficialAgentQuota,
  type SystemEventEnvelope
} from "@deepwrite/contracts";

vi.mock("electron", () => ({
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: () => Buffer.alloc(0),
    decryptString: () => ""
  }
}));

import { externalAgentHosts } from "./ipc/external-agent-hosts";
import {
  createOfficialAgentDebouncedSync,
  handleOfficialAgentCommands,
  type OfficialAgentCommandContext,
  type OfficialAgentFetcher
} from "./ipc/official-agent-commands";
import {
  OfficialAgentConfigError,
  OfficialAgentStore,
  normalizeOfficialAgentGatewayUrl,
  officialAgentWsUrl,
  type OfficialAgentSecureStorage
} from "./official-agent-store";

const SAMPLE_MODELS: OfficialAgentModel[] = [
  {
    id: "claude-sonnet-4-6",
    name: "Claude Sonnet 4.6",
    thoughtLevels: [
      { id: "low", name: "Low" },
      { id: "high", name: "High" }
    ],
    defaultThoughtLevel: "high"
  },
  {
    id: "gemini-2.5-pro",
    name: "Gemini 2.5 Pro",
    thoughtLevels: []
  }
];

const SAMPLE_QUOTA: OfficialAgentQuota = {
  mode: "requests",
  unlimited: false,
  limit: 100,
  used: 12,
  remaining: 88
};

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

function createMockSecureStorage(
  overrides: Partial<OfficialAgentSecureStorage> = {}
): OfficialAgentSecureStorage {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plainText: string) =>
      Buffer.from(`enc::${plainText}`, "utf8"),
    decryptString: (encrypted: Buffer) => {
      const text = encrypted.toString("utf8");
      if (!text.startsWith("enc::")) {
        throw new Error("corrupt ciphertext");
      }
      return text.slice(5);
    },
    ...overrides
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function makeCommand(type: string, payload: object = {}): CommandEnvelope {
  return CommandEnvelopeSchema.parse(
    createEnvelope(type, payload, { id: `cmd_${type.replace(/\./gu, "_")}` })
  );
}

describe("OfficialAgentStore and IPC coordinator", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "deepwrite-official-agent-"));
  });

  afterEach(async () => {
    vi.useRealTimers();
    await rm(tempDir, { recursive: true, force: true });
  });

  it("encrypts API key via safeStorage, never writes plaintext, and reloads cleanly", async () => {
    const secureStorage = createMockSecureStorage();
    const store = new OfficialAgentStore(tempDir, { secureStorage });
    const events: OfficialAgentConfigState[] = [];
    const unsubscribe = store.onChange((state) => events.push(state));

    const saved = await store.saveApiKey("dwag_live_secret_12345");
    expect(saved.hasApiKey).toBe(true);
    expect(JSON.stringify(saved)).not.toContain("dwag_live_secret_12345");
    expect(events).toHaveLength(1);

    const diskContent = await readFile(
      join(tempDir, "official-agent.json"),
      "utf8"
    );
    expect(diskContent).not.toContain("dwag_live_secret_12345");
    expect(diskContent).toContain("encryptedApiKey");

    const reloaded = new OfficialAgentStore(tempDir, { secureStorage });
    expect((await reloaded.getState()).hasApiKey).toBe(true);
    expect(await reloaded.resolveApiKey()).toBe("dwag_live_secret_12345");
    unsubscribe();
  });

  it("refuses plaintext persistence when safeStorage encryption is unavailable", async () => {
    const secureStorage = createMockSecureStorage({
      isEncryptionAvailable: () => false
    });
    const store = new OfficialAgentStore(tempDir, { secureStorage });

    await expect(store.saveApiKey("dwag_live_secret_999")).rejects.toThrow(
      OfficialAgentConfigError
    );
    await expect(
      store.saveApiKey("dwag_live_secret_999")
    ).rejects.toMatchObject({ code: "encryption_unavailable" });
    expect((await store.getState()).hasApiKey).toBe(false);
  });

  it("treats decryption failure as missing API key with a re-save prompt", async () => {
    const writer = new OfficialAgentStore(tempDir, {
      secureStorage: createMockSecureStorage()
    });
    await writer.saveApiKey("dwag_live_secret_abc");

    const brokenReader = new OfficialAgentStore(tempDir, {
      secureStorage: createMockSecureStorage({
        decryptString: () => {
          throw new Error("keychain changed");
        }
      })
    });

    const apiKey = await brokenReader.resolveApiKey();
    expect(apiKey).toBeUndefined();
    const state = await brokenReader.getState();
    expect(state.hasApiKey).toBe(false);
    expect(state.lastError).toContain("重新");
  });

  it("normalizes gatewayUrl and converts HTTP(S) to WS(S) /v1/ws", () => {
    expect(normalizeOfficialAgentGatewayUrl("http://127.0.0.1:8787///")).toBe(
      "http://127.0.0.1:8787"
    );
    expect(officialAgentWsUrl("http://127.0.0.1:8787/")).toBe(
      "ws://127.0.0.1:8787/v1/ws"
    );
    expect(officialAgentWsUrl("https://agent.deepwrite.cn/gw/")).toBe(
      "wss://agent.deepwrite.cn/gw/v1/ws"
    );
    expect(() => officialAgentWsUrl("ftp://example.com")).toThrow(
      OfficialAgentConfigError
    );
  });

  it("validates /v1/me/quota and /v1/public/models on saveConfig and preserves old config on failure", async () => {
    const secureStorage = createMockSecureStorage();
    const store = new OfficialAgentStore(tempDir, { secureStorage });
    const sentCommands: Array<{ target: string; command: CommandEnvelope }> =
      [];
    const fetchMock = vi.fn<OfficialAgentFetcher>(async (url, init) => {
      if (url === "https://gw.example.com/v1/me/quota") {
        const auth = new Headers(init?.headers).get("Authorization");
        if (auth === "Bearer dwag_live_good") {
          return jsonResponse({
            tenantId: "tenant_1",
            name: "Pro Key",
            maxConcurrentRuns: 3,
            quota: SAMPLE_QUOTA
          });
        }
        return jsonResponse({ error: "Invalid official agent API key." }, 401);
      }
      if (url === "https://gw.example.com/v1/public/models") {
        return jsonResponse({ models: SAMPLE_MODELS });
      }
      if (url === "https://bad.example.com/v1/me/quota") {
        return jsonResponse({ error: "unauthorized" }, 401);
      }
      throw new Error(`unexpected url: ${url}`);
    });

    const ctx: OfficialAgentCommandContext = {
      store,
      request: async (target, command) => {
        sentCommands.push({ target, command });
        return {
          status: "accepted",
          requestId: command.id,
          payload: { ok: true }
        };
      },
      broadcastEvent: vi.fn(),
      activeRuns: new Map(),
      requireWorkspaceAgentConfigStore: () => {
        throw new Error("not used");
      },
      requireLongAgentConfigStore: () => {
        throw new Error("not used");
      },
      fetch: fetchMock
    };

    const okResult = await handleOfficialAgentCommands(
      ctx,
      makeCommand("officialAgent.saveConfig", {
        gatewayUrl: "https://gw.example.com/",
        apiKey: "dwag_live_good"
      })
    );
    expect(okResult?.status).toBe("accepted");
    if (okResult?.status === "accepted") {
      const state = okResult.payload as OfficialAgentConfigState;
      expect(state.gatewayUrl).toBe("https://gw.example.com");
      expect(state.hasApiKey).toBe(true);
      expect(state.keyName).toBe("Pro Key");
      expect(state.tenantId).toBe("tenant_1");
      expect(state.maxConcurrentRuns).toBe(3);
      expect(state.quota).toEqual(SAMPLE_QUOTA);
      expect(state.models).toEqual(SAMPLE_MODELS);
      expect(state.connectionStatus).toBe("connected");
    }
    expect(
      sentCommands.some(
        ({ target, command }) =>
          target === "agent" &&
          command.type === "agent.official_agent_disconnect"
      )
    ).toBe(true);

    // Invalid key must be rejected WITHOUT overwriting the saved gatewayUrl or API key.
    const badResult = await handleOfficialAgentCommands(
      ctx,
      makeCommand("officialAgent.saveConfig", {
        gatewayUrl: "https://bad.example.com",
        apiKey: "dwag_live_wrong"
      })
    );
    expect(badResult?.status).toBe("rejected");
    if (badResult?.status === "rejected") {
      expect(badResult.error.code).toBe("officialAgent.gateway_auth_failed");
    }
    const preserved = await store.getState();
    expect(preserved.gatewayUrl).toBe("https://gw.example.com");
    expect(await store.resolveApiKey()).toBe("dwag_live_good");

    // clearApiKey resets quota/key metadata and disconnects agent.
    sentCommands.length = 0;
    const clearResult = await handleOfficialAgentCommands(
      ctx,
      makeCommand("officialAgent.clearApiKey", {})
    );
    expect(clearResult?.status).toBe("accepted");
    const afterClear = await store.getState();
    expect(afterClear.hasApiKey).toBe(false);
    expect(afterClear.quota).toBeNull();
    expect(afterClear.keyName).toBeUndefined();
    expect(afterClear.tenantId).toBeUndefined();
    expect(afterClear.connectionStatus).toBe("disconnected");
    expect(
      sentCommands.some(
        ({ target, command }) =>
          target === "agent" &&
          command.type === "agent.official_agent_disconnect"
      )
    ).toBe(true);
  });

  it("toggles disabledModelIds via setModelEnabled and enforces it in externalAgentHosts", async () => {
    const store = new OfficialAgentStore(tempDir, {
      secureStorage: createMockSecureStorage()
    });
    await store.saveApiKey("dwag_live_active");

    const ctx: OfficialAgentCommandContext = {
      store,
      request: async (_target, command) => ({
        status: "accepted",
        requestId: command.id,
        payload: { ok: true }
      }),
      broadcastEvent: vi.fn(),
      activeRuns: new Map(),
      requireWorkspaceAgentConfigStore: () => {
        throw new Error("not used");
      },
      requireLongAgentConfigStore: () => {
        throw new Error("not used");
      }
    };

    const disabledRes = await handleOfficialAgentCommands(
      ctx,
      makeCommand("officialAgent.setModelEnabled", {
        modelId: "claude-sonnet-4-6",
        enabled: false
      })
    );
    expect(disabledRes?.status).toBe("accepted");
    expect((await store.getState()).disabledModelIds).toEqual([
      "claude-sonnet-4-6"
    ]);

    const host = externalAgentHosts["official-agent"](
      {
        officialAgent: store,
        supervisor: {
          requestCommand: vi.fn()
        } as unknown as OfficialAgentCommandContext["request"] & {
          requestCommand: OfficialAgentCommandContext["request"];
        } as never,
        requireAgentTeamConfigStore: () => {
          throw new Error("not used");
        }
      },
      { provider: "official-agent", model: "claude-sonnet-4-6" }
    );
    expect(() => host.requireEnabled()).toThrow(OfficialAgentConfigError);

    await handleOfficialAgentCommands(
      ctx,
      makeCommand("officialAgent.setModelEnabled", {
        modelId: "claude-sonnet-4-6",
        enabled: true
      })
    );
    expect((await store.getState()).disabledModelIds).toEqual([]);
    expect(() => host.requireEnabled()).not.toThrow();
  });

  it("tests connection via WSS agent.official_agent_ping with key and via HTTP /health without key", async () => {
    const store = new OfficialAgentStore(tempDir, {
      secureStorage: createMockSecureStorage(),
      defaultGatewayUrl: "https://gw.example.com"
    });
    const requests: CommandEnvelope[] = [];
    const fetchMock = vi.fn<OfficialAgentFetcher>(async (url) => {
      if (url === "https://gw.example.com/health") {
        return jsonResponse({ status: "ok" });
      }
      if (url === "https://gw.example.com/v1/public/models") {
        return jsonResponse({ models: SAMPLE_MODELS });
      }
      return jsonResponse({ error: "not found" }, 404);
    });

    const ctx: OfficialAgentCommandContext = {
      store,
      request: async (_target, command): Promise<CommandResult> => {
        requests.push(command);
        if (command.type === "agent.official_agent_ping") {
          return {
            status: "accepted",
            requestId: command.id,
            payload: {
              ok: true,
              latencyMs: 42,
              tenantId: "tenant_ws",
              keyName: "WS Key",
              maxConcurrentRuns: 4,
              quota: SAMPLE_QUOTA,
              models: SAMPLE_MODELS
            }
          };
        }
        return { status: "accepted", requestId: command.id, payload: {} };
      },
      broadcastEvent: vi.fn(),
      activeRuns: new Map(),
      requireWorkspaceAgentConfigStore: () => {
        throw new Error("not used");
      },
      requireLongAgentConfigStore: () => {
        throw new Error("not used");
      },
      fetch: fetchMock
    };

    // Without API key: HTTP /health + /v1/public/models -> disconnected
    const noKeyRes = await handleOfficialAgentCommands(
      ctx,
      makeCommand("officialAgent.testConnection", {})
    );
    expect(noKeyRes?.status).toBe("accepted");
    if (noKeyRes?.status === "accepted") {
      const state = noKeyRes.payload as OfficialAgentConfigState;
      expect(state.connectionStatus).toBe("disconnected");
      expect(state.models).toEqual(SAMPLE_MODELS);
      expect(typeof state.latencyMs).toBe("number");
    }
    expect(requests).toHaveLength(0);

    // With API key: WSS agent.official_agent_ping -> connected + RTT + quota/models
    await store.saveApiKey("dwag_live_ws_key");
    const withKeyRes = await handleOfficialAgentCommands(
      ctx,
      makeCommand("officialAgent.testConnection", {})
    );
    expect(withKeyRes?.status).toBe("accepted");
    if (withKeyRes?.status === "accepted") {
      const state = withKeyRes.payload as OfficialAgentConfigState;
      expect(state.connectionStatus).toBe("connected");
      expect(state.latencyMs).toBe(42);
      expect(state.tenantId).toBe("tenant_ws");
      expect(state.keyName).toBe("WS Key");
      expect(state.quota).toEqual(SAMPLE_QUOTA);
    }
    expect(requests).toHaveLength(1);
    expect(requests[0]?.type).toBe("agent.official_agent_ping");
    if (requests[0]?.type === "agent.official_agent_ping") {
      expect(requests[0].payload).toEqual({
        wsUrl: "wss://gw.example.com/v1/ws",
        apiKey: "dwag_live_ws_key"
      });
    }
  });

  it("coordinates applyMappingWriteback with Core, Agent writeback ack, and library resource_changed broadcast", async () => {
    const store = new OfficialAgentStore(tempDir, {
      secureStorage: createMockSecureStorage(),
      defaultGatewayUrl: "http://127.0.0.1:8787"
    });
    await store.saveApiKey("dwag_live_wb_key");

    const dispatched: Array<{ target: string; command: CommandEnvelope }> = [];
    const broadcasted: SystemEventEnvelope[] = [];
    const activeRuns = new Map();

    const ctx: OfficialAgentCommandContext = {
      store,
      request: async (target, command): Promise<CommandResult> => {
        dispatched.push({ target, command });
        if (command.type === "core.official_agent_apply_writeback") {
          return {
            status: "accepted",
            requestId: command.id,
            payload: {
              results: [
                {
                  path: "materials/world/entry.md",
                  status: "applied",
                  libraryId: "lib_world",
                  entryId: "entry_1"
                },
                {
                  path: "materials/world/discarded.md",
                  status: "discarded",
                  libraryId: "lib_world",
                  entryId: "entry_2"
                }
              ],
              ackEntries: [{ path: "materials/world/entry.md", sha256: SHA_A }],
              discardPaths: ["materials/world/discarded.md"]
            }
          };
        }
        return {
          status: "accepted",
          requestId: command.id,
          payload: { ok: true }
        };
      },
      broadcastEvent: (event) => broadcasted.push(event),
      activeRuns,
      requireWorkspaceAgentConfigStore: () => {
        throw new Error("not used");
      },
      requireLongAgentConfigStore: () => {
        throw new Error("not used");
      }
    };

    // Busy workId is rejected with officialAgent.work_busy
    activeRuns.set("run_1", {
      sessionId: "sess_1",
      correlationId: "corr_1",
      accepted: true,
      externalResourceIds: ["book_1"],
      runtime: { mode: "provider" }
    });
    const busyRes = await handleOfficialAgentCommands(
      ctx,
      makeCommand("officialAgent.applyMappingWriteback", {
        workId: "book_1",
        entries: [{ path: "materials/world/entry.md", action: "apply" }]
      })
    );
    expect(busyRes?.status).toBe("rejected");
    if (busyRes?.status === "rejected") {
      expect(busyRes.error.code).toBe("officialAgent.work_busy");
    }

    // Once idle, applies writeback, sends agent.official_agent_writeback_ack, and broadcasts library change
    activeRuns.clear();
    const res = await handleOfficialAgentCommands(
      ctx,
      makeCommand("officialAgent.applyMappingWriteback", {
        workId: "book_1",
        entries: [
          { path: "materials/world/entry.md", action: "apply" },
          { path: "materials/world/discarded.md", action: "discard" }
        ]
      })
    );
    expect(res?.status).toBe("accepted");
    expect(dispatched).toHaveLength(2);
    expect(dispatched[0]?.target).toBe("core");
    expect(dispatched[0]?.command.type).toBe(
      "core.official_agent_apply_writeback"
    );
    expect(dispatched[1]?.target).toBe("agent");
    expect(dispatched[1]?.command.type).toBe(
      "agent.official_agent_writeback_ack"
    );
    if (dispatched[1]?.command.type === "agent.official_agent_writeback_ack") {
      expect(dispatched[1].command.payload).toEqual({
        wsUrl: "ws://127.0.0.1:8787/v1/ws",
        apiKey: "dwag_live_wb_key",
        workId: "book_1",
        ackEntries: [{ path: "materials/world/entry.md", sha256: SHA_A }],
        discardPaths: ["materials/world/discarded.md"]
      });
    }
    expect(broadcasted).toHaveLength(1);
    expect(broadcasted[0]?.type).toBe("externalControl.resource_changed");
    if (broadcasted[0]?.type === "externalControl.resource_changed") {
      expect(broadcasted[0].payload).toEqual({
        domain: "library",
        resourceId: "lib_world"
      });
    }
  });

  it("coalesces rapid edits via createOfficialAgentDebouncedSync", async () => {
    vi.useFakeTimers();
    const calls: Array<{ workId: string; target: string }> = [];
    const warn = vi.fn();
    const debounced = createOfficialAgentDebouncedSync(
      async (work) => {
        calls.push(work);
      },
      1_500,
      warn
    );

    debounced.remember("book_1", "short");
    debounced.schedule();
    await vi.advanceTimersByTimeAsync(800);
    debounced.schedule();
    await vi.advanceTimersByTimeAsync(800);
    expect(calls).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(700);
    expect(calls).toEqual([{ workId: "book_1", target: "short" }]);

    // Cancellation prevents execution
    debounced.schedule();
    debounced.cancel();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();

    // Sync failures are logged as warnings without unhandled rejections
    const failing = createOfficialAgentDebouncedSync(
      async () => {
        throw new Error("gateway offline");
      },
      1_500,
      warn
    );
    failing.remember("book_2", "script");
    failing.schedule();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("prepares official-agent runtime via Core mapping sources without touching Antigravity", async () => {
    const store = new OfficialAgentStore(tempDir, {
      secureStorage: createMockSecureStorage(),
      defaultGatewayUrl: "https://gw.example.com"
    });
    await store.saveApiKey("dwag_live_run_key");

    const coreRequests: CommandEnvelope[] = [];
    const preparedWorks: Array<{ workId: string; target: string }> = [];
    const host = externalAgentHosts["official-agent"](
      {
        officialAgent: store,
        onOfficialAgentWorkPrepared: (work) => preparedWorks.push(work),
        supervisor: {
          requestCommand: async (
            _target: "core" | "agent",
            command: CommandEnvelope
          ): Promise<CommandResult> => {
            coreRequests.push(command);
            return {
              status: "accepted",
              requestId: command.id,
              payload: {
                workId: "book_short_1",
                treeHash: SHA_B,
                sources: [
                  {
                    path: "AGENTS.md",
                    kind: "fixed",
                    sha256: SHA_A,
                    size: 10,
                    content: "# AGENTS"
                  }
                ]
              }
            };
          }
        } as never,
        requireAgentTeamConfigStore: () =>
          ({
            resolve: async () => []
          }) as never
      },
      { provider: "official-agent", model: "claude-sonnet-4-6" }
    );

    host.requireEnabled();
    const started = await host.beginRun();
    const runtime = await started.prepareRuntime(
      {
        sessionId: "sess_1",
        prompt: "帮我润色开头",
        workspaceContext: {
          shortWorkspace: {
            id: "book_short_1",
            title: "测试短篇",
            genre: "都市",
            summary: "",
            characters: [],
            plot: [],
            manuscript: "",
            activeTab: "manuscript",
            materialLibraries: [],
            skillLibraries: [],
            worldLibraries: []
          } as never
        }
      } as never,
      "zh-CN",
      {
        id: "short",
        name: "短篇助手",
        systemPrompt: "你是短篇小说助手。"
      } as never,
      undefined
    );

    expect(coreRequests).toHaveLength(1);
    expect(coreRequests[0]?.type).toBe("core.official_agent_mapping_sources");
    expect(runtime).toEqual({
      provider: "official-agent",
      workId: "book_short_1",
      gatewayUrl: "https://gw.example.com",
      wsUrl: "wss://gw.example.com/v1/ws",
      apiKey: "dwag_live_run_key",
      treeHash: SHA_B,
      sources: [
        {
          path: "AGENTS.md",
          kind: "fixed",
          sha256: SHA_A,
          size: 10,
          content: "# AGENTS"
        }
      ]
    });
    expect(preparedWorks).toEqual([
      { workId: "book_short_1", target: "short" }
    ]);
    started.release();
  });
});
