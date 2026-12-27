import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CommandEnvelopeSchema,
  OFFICIAL_AGENT_TEST_TIMEOUT_MS,
  createEnvelope,
  type CommandEnvelope,
  type CommandResult,
  type OfficialAgentHost,
  type SystemEventEnvelope
} from "@deepwrite/contracts";
import {
  OfficialAgentSessionTokenCache,
  type SiteAgentFetcher
} from "./deepwrite-site-agent-api";
import { externalAgentHosts } from "./ipc/external-agent-hosts";
import {
  handleOfficialAgentCommands,
  createOfficialAgentDebouncedSync,
  clearOfficialAgentAccount,
  resolveOfficialAgentSessionTicket,
  resolveSiteModelSession,
  syncOfficialAgentWork,
  type OfficialAgentCommandContext
} from "./ipc/official-agent-commands";
import {
  OfficialAgentStore,
  resolveOfficialAgentHostSelection
} from "./official-agent-store";

const SITE_API_BASE = "https://site.example.test";
const SHA_A = "a".repeat(64);

function makeHost(
  overrides: Partial<OfficialAgentHost> = {}
): OfficialAgentHost {
  return {
    id: "ah_hk01",
    name: "香港节点 01",
    region: "HK",
    description: "主力低延迟节点",
    publicWsUrl: "wss://hk01.example.test/v1/ws",
    healthStatus: "online",
    maintenanceMode: false,
    selectable: true,
    activeRuns: 2,
    maxConcurrentRuns: 10,
    queuedRuns: 0,
    maxQueueSize: 50,
    maxTenantConcurrentRuns: 2,
    queueTimeoutSeconds: 300,
    maxProjectsPerUser: 5,
    models: [
      {
        id: "claude-sonnet-4-5",
        name: "Claude Sonnet 4.5",
        thoughtLevels: [
          { id: "low", name: "Low" },
          { id: "high", name: "High" }
        ],
        defaultThoughtLevel: "high",
        pricingUsdPerMillion: {
          input: "3",
          output: "15",
          cacheRead: "0.3",
          cacheWrite: "3.75"
        },
        priced: true
      }
    ],
    ...overrides
  };
}

function makeOverviewApiPayload(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      queried_at: "2026-12-03T12:00:00Z",
      tenant_id: "key_01H",
      key_name: "主力小站密钥",
      model_quota: {
        currency: "CNY",
        status: "active",
        unlimited: false,
        total: "100.00",
        used: "25.50",
        remaining: "74.50",
        target_revision: "rev_1"
      },
      agent_wallet: {
        currency: "USD",
        status: "active",
        total_credited: "10.000000",
        used: "2.345000",
        reserved: "0.200000",
        available: "7.455000",
        debt: "0",
        last_selected_host_id: "ah_sg01"
      },
      transfer_policy: {
        enabled: true,
        cny_per_usd: "7.2",
        cny_per_usd_micros: 7_200_000,
        min_transfer_cny: "1",
        max_transfer_cny: "10000",
        min_start_balance_usd: "0.01"
      },
      hosts: [
        {
          id: "ah_hk01",
          name: "香港节点 01",
          region: "HK",
          description: "低延迟节点",
          public_ws_url: "wss://hk01.example.test/v1/ws",
          health_status: "online",
          maintenance_mode: false,
          selectable: true,
          active_runs: 1,
          max_concurrent_runs: 10,
          queued_runs: 0,
          max_queue_size: 50,
          max_tenant_concurrent_runs: 2,
          queue_timeout_seconds: 300,
          max_projects_per_user: 5,
          models: [
            {
              id: "claude-sonnet-4-5",
              name: "Claude Sonnet 4.5",
              thoughtLevels: [{ id: "high", name: "High" }],
              defaultThoughtLevel: "high",
              pricing_usd_per_million: {
                input: "3",
                output: "15",
                cache_read: "0.3",
                cache_write: "3.75"
              },
              priced: true
            }
          ]
        },
        {
          id: "ah_sg01",
          name: "新加坡节点 01",
          region: "SG",
          description: "备用节点",
          public_ws_url: "wss://sg01.example.test/v1/ws",
          health_status: "online",
          maintenance_mode: false,
          selectable: true,
          active_runs: 0,
          max_concurrent_runs: 10,
          queued_runs: 0,
          max_queue_size: 50,
          max_tenant_concurrent_runs: 2,
          queue_timeout_seconds: 300,
          max_projects_per_user: 5,
          models: [
            {
              id: "gemini-2.5-pro",
              name: "Gemini 2.5 Pro",
              thoughtLevels: [],
              pricing_usd_per_million: {
                input: "1.25",
                output: "10",
                cache_read: "0.31",
                cache_write: "0"
              },
              priced: true
            }
          ]
        }
      ],
      ...overrides
    }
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

describe("resolveOfficialAgentHostSelection", () => {
  const hkOnline = makeHost({ id: "ah_hk01", selectable: true });
  const sgOffline = makeHost({
    id: "ah_sg01",
    name: "新加坡 01",
    healthStatus: "offline",
    selectable: false
  });
  const jpMaint = makeHost({
    id: "ah_jp01",
    name: "日本 01",
    maintenanceMode: true,
    selectable: false
  });

  it("keeps local remembered host even when offline or in maintenance without silent switch", () => {
    expect(
      resolveOfficialAgentHostSelection("ah_sg01", "ah_hk01", [
        hkOnline,
        sgOffline
      ])
    ).toEqual({
      selectedHostId: "ah_sg01",
      unavailableReason: "offline",
      shouldPersistPreferredHost: false
    });

    expect(
      resolveOfficialAgentHostSelection("ah_jp01", "ah_hk01", [
        hkOnline,
        jpMaint
      ])
    ).toEqual({
      selectedHostId: "ah_jp01",
      unavailableReason: "maintenance",
      shouldPersistPreferredHost: false
    });
  });

  it("inherits server lastSelectedHostId when local selection is empty", () => {
    expect(
      resolveOfficialAgentHostSelection(null, "ah_hk01", [sgOffline, hkOnline])
    ).toEqual({
      selectedHostId: "ah_hk01",
      shouldPersistPreferredHost: false
    });
  });

  it("auto-selects first selectable host and flags preference persist when none remembered", () => {
    expect(
      resolveOfficialAgentHostSelection(null, null, [sgOffline, hkOnline])
    ).toEqual({
      selectedHostId: "ah_hk01",
      shouldPersistPreferredHost: true
    });
  });
});

describe("OfficialAgentStore v2 migration and IPC commands", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "deepwrite-official-agent-v2-"));
  });

  afterEach(async () => {
    vi.useRealTimers();
    await rm(tempDir, { recursive: true, force: true });
  });

  it("smoothly migrates legacy v1 official-agent.json to v2 without errors", async () => {
    const legacyRecord = {
      version: 1,
      gatewayUrl: "http://legacy-gateway.local:8787",
      encryptedApiKey: "base64_legacy_key_blob",
      disabledModelIds: ["claude-sonnet-4-5", "claude-sonnet-4-5"],
      models: [{ id: "old-model", name: "Old", thoughtLevels: [] }],
      quota: {
        mode: "requests",
        unlimited: false,
        limit: 100,
        used: 5,
        remaining: 95
      }
    };
    await writeFile(
      join(tempDir, "official-agent.json"),
      JSON.stringify(legacyRecord, null, 2),
      "utf8"
    );

    const store = new OfficialAgentStore(tempDir);
    const state = await store.getState();

    expect(state.hasSiteApiKey).toBe(false);
    expect(state.disabledModelIds).toEqual(["claude-sonnet-4-5"]);
    expect(state.hosts).toEqual([]);
    expect(state.selectedHostId).toBeNull();
    expect(state.lastError).toBeUndefined();

    const migratedDisk = JSON.parse(
      await readFile(join(tempDir, "official-agent.json"), "utf8")
    ) as Record<string, unknown>;
    expect(migratedDisk.version).toBe(2);
    expect("gatewayUrl" in migratedDisk).toBe(false);
    expect("encryptedApiKey" in migratedDisk).toBe(false);
    expect("quota" in migratedDisk).toBe(false);
    expect(migratedDisk.disabledModelIds).toEqual(["claude-sonnet-4-5"]);
  });

  it("loads overview via DeepwriteApi, remembers selected host across restart, and transfers quota", async () => {
    const store = new OfficialAgentStore(tempDir);
    const tokenCache = new OfficialAgentSessionTokenCache();
    const sentInternal: Array<{ worker: string; command: CommandEnvelope }> =
      [];
    const fetchMock = vi.fn<SiteAgentFetcher>(async (input, init) => {
      const url = new URL(input);
      if (url.pathname === "/v1/site/agent/overview") {
        expect(new Headers(init?.headers).get("Authorization")).toBe(
          "Bearer dw_sk_unified"
        );
        return jsonResponse(makeOverviewApiPayload());
      }
      if (
        url.pathname === "/v1/site/agent/preferences/host" &&
        init?.method === "PUT"
      ) {
        return jsonResponse({ data: { host_id: "ah_hk01" } });
      }
      if (
        url.pathname === "/v1/site/agent/transfer" &&
        init?.method === "POST"
      ) {
        return jsonResponse({
          data: {
            transfer_id: "atr_001",
            idempotency_key: "idem_1",
            cny_deducted: "36",
            usd_credited: "5",
            cny_per_usd: "7.2",
            model_quota: {
              currency: "CNY",
              status: "active",
              unlimited: false,
              total: "64",
              used: "25.5",
              remaining: "38.5"
            },
            agent_wallet: {
              currency: "USD",
              status: "active",
              total_credited: "15.000000",
              used: "2.345000",
              reserved: "0.200000",
              available: "12.455000",
              debt: "0",
              last_selected_host_id: "ah_hk01"
            }
          }
        });
      }
      if (
        url.pathname === "/v1/site/agent/hosts/ah_hk01/projects/work-busy" &&
        init?.method === "DELETE"
      ) {
        return jsonResponse(
          {
            error: {
              code: "project_in_use",
              message: "该作品正在执行云端智能体任务，请先取消后再清理"
            }
          },
          409
        );
      }
      return jsonResponse({ error: { code: "not_found" } }, 404);
    });

    const ctx: OfficialAgentCommandContext = {
      store,
      tokenCache,
      resolveSiteApiKey: async () => "dw_sk_unified",
      request: async (worker, command): Promise<CommandResult> => {
        sentInternal.push({ worker, command });
        return {
          status: "accepted",
          requestId: command.id,
          payload: { ok: true }
        };
      },
      broadcastEvent: (_event: SystemEventEnvelope) => undefined,
      activeRuns: new Map(),
      requireWorkspaceAgentConfigStore: () => ({}) as never,
      requireLongAgentConfigStore: () => ({}) as never,
      fetch: fetchMock,
      siteApiBaseUrl: SITE_API_BASE
    };

    const overviewRes = await handleOfficialAgentCommands(
      ctx,
      makeCommand("officialAgent.getOverview")
    );
    expect(overviewRes?.status).toBe("accepted");
    // Inherits server last_selected_host_id = ah_sg01
    expect(store.getStateSync().selectedHostId).toBe("ah_sg01");
    expect(store.getStateSync().models.map((m) => m.id)).toEqual([
      "gemini-2.5-pro"
    ]);

    // Switch host to ah_hk01 -> disconnects old WS and remembers locally
    const selectRes = await handleOfficialAgentCommands(
      ctx,
      makeCommand("officialAgent.selectHost", { hostId: "ah_hk01" })
    );
    expect(selectRes?.status).toBe("accepted");
    expect(
      sentInternal.some(
        (entry) => entry.command.type === "agent.official_agent_disconnect"
      )
    ).toBe(true);
    expect(store.getStateSync().selectedHostId).toBe("ah_hk01");
    expect(store.getStateSync().models.map((m) => m.id)).toEqual([
      "claude-sonnet-4-5"
    ]);

    // Restarting store restores remembered host ah_hk01
    const restartedStore = new OfficialAgentStore(tempDir);
    expect((await restartedStore.getState()).selectedHostId).toBe("ah_hk01");

    // Transfer CNY -> USD updates store balances
    const transferRes = await handleOfficialAgentCommands(
      ctx,
      makeCommand("officialAgent.transferQuota", {
        tenantId: "key_01H",
        amountCny: "36",
        idempotencyKey: "idem_1"
      })
    );
    expect(transferRes?.status).toBe("accepted");
    expect(store.getStateSync().wallet?.available).toBe("12.455000");
    expect(store.getStateSync().modelQuota?.remaining).toBe("38.5");

    const wrongTenant = await handleOfficialAgentCommands(
      ctx,
      makeCommand("officialAgent.transferQuota", {
        tenantId: "signed-out-tenant",
        amountCny: "36",
        idempotencyKey: "stale-dialog"
      })
    );
    expect(wrongTenant?.status).toBe("rejected");
    expect(
      fetchMock.mock.calls.filter(([url]) => url.endsWith("/transfer"))
    ).toHaveLength(1);

    // 409 active project deletion rejects with unified official_agent.project_in_use code
    const deleteRes = await handleOfficialAgentCommands(
      ctx,
      makeCommand("officialAgent.deleteHostProject", {
        hostId: "ah_hk01",
        workId: "work-busy"
      })
    );
    expect(deleteRes?.status).toBe("rejected");
    if (deleteRes?.status === "rejected") {
      expect(deleteRes.error.code).toBe("official_agent.project_in_use");
    }
  });

  it("uses a full handshake budget and retains the worker's sanitized network diagnostic", async () => {
    const store = new OfficialAgentStore(tempDir);
    const tokenCache = new OfficialAgentSessionTokenCache();
    const diagnostic = "ENOTFOUND node.example.test";
    const request = vi.fn<OfficialAgentCommandContext["request"]>(
      async (_worker, command) => ({
        status: "rejected",
        requestId: command.id,
        error: { code: "dns_error", message: diagnostic }
      })
    );
    const ctx: OfficialAgentCommandContext = {
      store,
      tokenCache,
      resolveSiteApiKey: async () => "dw_sk_test",
      request,
      broadcastEvent: () => undefined,
      activeRuns: new Map(),
      requireWorkspaceAgentConfigStore: () => ({}) as never,
      requireLongAgentConfigStore: () => ({}) as never,
      siteApiBaseUrl: SITE_API_BASE,
      fetch: async (url) =>
        url.endsWith("/overview")
          ? jsonResponse(makeOverviewApiPayload())
          : jsonResponse({
              data: {
                host_id: "ah_sg01",
                ws_url: "wss://node.example.test/ws",
                token: "dwgt_v1.test.sig",
                expires_at: new Date(Date.now() + 600_000).toISOString()
              }
            })
    };
    await handleOfficialAgentCommands(
      ctx,
      makeCommand("officialAgent.getOverview")
    );
    const result = await handleOfficialAgentCommands(
      ctx,
      makeCommand("officialAgent.testConnection", { hostId: "ah_sg01" })
    );
    expect(request).toHaveBeenCalledWith(
      "agent",
      expect.objectContaining({
        type: "agent.official_agent_ping",
        payload: expect.objectContaining({
          wsUrl: "wss://node.example.test/ws"
        })
      }),
      OFFICIAL_AGENT_TEST_TIMEOUT_MS
    );
    expect(result).toMatchObject({
      status: "accepted",
      payload: {
        connectionStatus: "error",
        lastError: diagnostic,
        lastErrorCode: "dns_error"
      }
    });
  });

  it("revokes queued and in-flight pre-sync and ticket refresh when accounts switch on the same host", async () => {
    const store = new OfficialAgentStore(tempDir);
    const tokenCache = new OfficialAgentSessionTokenCache();
    function deferred() {
      let resolve!: () => void;
      const promise = new Promise<void>((done) => {
        resolve = done;
      });
      return { resolve, promise };
    }
    const mappingStarted = deferred();
    const mappingReady = deferred();
    const syncDone = deferred();
    const warn = vi.fn();
    let key = "account-A";
    const uploaded: string[] = [];
    const debouncedSync = createOfficialAgentDebouncedSync(
      async (active) => {
        try {
          await syncOfficialAgentWork(
            ctx,
            { workId: active.workId, workType: "short" },
            active
          );
        } finally {
          syncDone.resolve();
        }
      },
      1,
      warn
    );
    const ctx: OfficialAgentCommandContext = {
      store,
      tokenCache,
      debouncedSync,
      siteApiBaseUrl: SITE_API_BASE,
      resolveSiteApiKey: async () => key,
      requireWorkspaceAgentConfigStore: () =>
        ({ resolve: async () => ({ systemPrompt: "write" }) }) as never,
      requireLongAgentConfigStore: () => ({}) as never,
      activeRuns: new Map(),
      broadcastEvent: () => undefined,
      fetch: async () =>
        jsonResponse({
          data: {
            host_id: "shared-host",
            ws_url: "wss://shared.test/ws",
            token: "dwgt_v1.test.sig",
            expires_at: new Date(Date.now() + 600_000).toISOString()
          }
        }),
      request: async (service, command) => {
        if (service === "core") {
          mappingStarted.resolve();
          await mappingReady.promise;
          return {
            status: "accepted",
            requestId: command.id,
            payload: { workId: "work-A", treeHash: SHA_A, sources: [] }
          };
        }
        if (command.type === "agent.official_agent_disconnect")
          return { status: "accepted", requestId: command.id, payload: {} };
        uploaded.push(key);
        return {
          status: "accepted",
          requestId: command.id,
          payload: {
            workId: "work-A",
            treeHash: SHA_A,
            status: "committed",
            uploadedBlobs: 0,
            dirtyPaths: []
          }
        };
      }
    };
    await store.updateSnapshot({
      tenantId: "tenant-A",
      selectedHostId: "shared-host"
    });
    const { scope } = await resolveOfficialAgentSessionTicket(ctx);
    debouncedSync.remember({
      workId: "work-A",
      target: "short",
      hostId: "shared-host",
      scope
    });
    debouncedSync.schedule();
    await mappingStarted.promise;
    debouncedSync.schedule();
    key = "account-B";
    await clearOfficialAgentAccount(ctx);
    await store.updateSnapshot({
      tenantId: "tenant-B",
      selectedHostId: "shared-host"
    });
    await expect(
      resolveOfficialAgentSessionTicket(ctx, { hostId: "shared-host", scope })
    ).rejects.toThrow();
    mappingReady.resolve();
    await syncDone.promise;
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(debouncedSync.getActive()).toBeUndefined();
    expect(uploaded).toEqual([]);
    expect(store.getStateSync().workHostBindings).toEqual({});
    await syncOfficialAgentWork(ctx, { workId: "work-A", workType: "short" });
    expect(uploaded).toEqual(["account-B"]);
    expect(debouncedSync.getActive()?.scope.tenantId).toBe("tenant-B");
  });

  it("binds site turns and writeback to their site route and rejects changed tenants, ticket identities and keys", async () => {
    const store = new OfficialAgentStore(tempDir);
    const tokenCache = new OfficialAgentSessionTokenCache();
    const input = {
      workId: "short-work",
      dwSessionId: "session",
      publicModelId: "writer"
    };
    const claims = {
      host_id: "site-host",
      tenant_id: "key-1",
      billing_mode: "site_cny",
      site_model_id: "model",
      public_model_id: "writer",
      source_id: "source",
      upstream_model_id: "locked"
    };
    const fetch = vi.fn<SiteAgentFetcher>(async () =>
      jsonResponse({
        data: {
          host_id: claims.host_id,
          host_name: "Host",
          ws_url: "wss://site.example.test/ws",
          public_model_id: "writer",
          upstream_model_id: "locked",
          has_fallback_hosts: true,
          routing_reason: "load",
          max_tenant_concurrent_runs: 2,
          queue_timeout_seconds: 300,
          token: `dwgt_v1.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.fixture`,
          expires_at: new Date(Date.now() + 900000).toISOString()
        }
      })
    );
    const ctx = {
      store,
      tokenCache,
      resolveSiteApiKey: async () => "fixture-key",
      fetch,
      siteApiBaseUrl: SITE_API_BASE
    };
    const { scope } = await resolveSiteModelSession(ctx, input);
    expect(scope.tenantId).toBe("key-1");
    expect(store.getStateSync().selectedHostId).toBeNull();
    expect(
      new OfficialAgentStore(tempDir).getStateSync().workHostBindings[
        input.workId
      ]
    ).toMatchObject({
      hostId: "site-host",
      siteModel: { publicModelId: "writer", dwSessionId: "session" }
    });
    await store.updateSnapshot({
      tenantId: "key-1",
      selectedHostId: "wallet-host"
    });
    const path = "materials/story/start.md";
    const acks: CommandEnvelope[] = [];
    const writeback = () =>
      handleOfficialAgentCommands(
        {
          ...ctx,
          request: async (worker, command) => {
            if (worker === "agent") acks.push(command);
            return {
              status: "accepted",
              requestId: command.id,
              payload: {
                results: [{ path, status: "applied" }],
                ackEntries: [{ path, sha256: SHA_A }],
                discardPaths: []
              }
            };
          },
          activeRuns: new Map(),
          broadcastEvent: vi.fn(),
          requireWorkspaceAgentConfigStore: () => ({}) as never,
          requireLongAgentConfigStore: () => ({}) as never
        },
        makeCommand("officialAgent.applyMappingWriteback", {
          workId: input.workId,
          entries: [{ path, action: "apply" }]
        })
      );
    await expect(writeback()).resolves.toMatchObject({ status: "accepted" });
    expect(acks).toMatchObject([
      {
        type: "agent.official_agent_writeback_ack",
        payload: {
          hostId: "site-host",
          siteModel: { publicModelId: "writer", upstreamModelId: "locked" },
          scope,
          ackEntries: [{ path, sha256: SHA_A }]
        }
      }
    ]);
    claims.host_id = "other-node";
    await writeback();
    expect(acks).toHaveLength(1);
    claims.host_id = "site-host";
    fetch.mockClear();
    claims.tenant_id = "key-2";
    await expect(
      resolveSiteModelSession(ctx, input, scope)
    ).rejects.toMatchObject({ code: "operation_failed" });
    claims.tenant_id = "key-1";
    claims.billing_mode = "agent_wallet";
    await expect(
      resolveSiteModelSession(ctx, input, scope)
    ).rejects.toMatchObject({ code: "session_token_failed" });
    tokenCache.invalidate();
    await expect(
      resolveSiteModelSession(ctx, input, scope)
    ).rejects.toMatchObject({ code: "operation_failed" });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(store.getStateSync().selectedHostId).toBe("wallet-host");
  });

  it("prepares managed runtime with dwgt_v1 ticket and rejects unconfigured/offline hosts with official_agent.* codes", async () => {
    const store = new OfficialAgentStore(tempDir);
    const tokenCache = new OfficialAgentSessionTokenCache();

    const hostAdapter = externalAgentHosts["official-agent"](
      {
        supervisor: {
          requestCommand: async () => ({
            status: "accepted",
            requestId: "req_1",
            payload: { workId: "work-1", treeHash: SHA_A, sources: [] }
          })
        } as never,
        requireAgentTeamConfigStore: () =>
          ({ resolve: async () => [] }) as never,
        officialAgent: store,
        officialAgentTokenCache: tokenCache,
        resolveSiteOfficialApiKey: async () => "dw_sk_unified",
        officialAgentSiteApiBaseUrl: SITE_API_BASE,
        officialAgentFetch: async () =>
          jsonResponse({
            data: {
              host_id: "ah_hk01",
              host_name: "香港节点 01",
              ws_url: "wss://hk01.example.test/v1/ws",
              token: "dwgt_v1.payload.sig",
              expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
              max_tenant_concurrent_runs: 2,
              max_projects_per_user: 5,
              queue_timeout_seconds: 300
            }
          })
      },
      { provider: "official-agent", model: "claude-sonnet-4-5" }
    );

    // Without key -> missing_site_api_key
    expect(() => hostAdapter.requireEnabled()).toThrow();
    const rejected = hostAdapter.rejected(
      "cmd_1",
      (() => {
        try {
          hostAdapter.requireEnabled();
        } catch (err) {
          return err;
        }
        return null;
      })()
    );
    expect(rejected.status).toBe("rejected");
    if (rejected.status === "rejected") {
      expect(rejected.error.code).toBe("official_agent.missing_site_api_key");
    }

    // Apply overview & run beginRun -> produces dwgt_v1 runtime without apiKey/gatewayUrl
    await store.applyOverview({
      queriedAt: "2026-12-03T12:00:00Z",
      tenantId: "key_01H",
      keyName: "主力 Key",
      modelQuota: {
        currency: "CNY",
        status: "active",
        unlimited: false,
        total: "100",
        used: "0",
        remaining: "100"
      },
      agentWallet: {
        currency: "USD",
        status: "active",
        totalCredited: "10",
        used: "0",
        reserved: "0",
        available: "10",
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
      hosts: [makeHost()]
    });

    const begun = await hostAdapter.beginRun();
    const runtime = await begun.prepareRuntime(
      {
        sessionId: "sess-1",
        message: "hello",
        history: [],
        model: {},
        workspaceContext: {
          shortWorkspace: {
            id: "work-1",
            title: "短篇",
            genre: "悬疑",
            documents: []
          } as never
        }
      } as never,
      "zh-CN",
      { id: "short", systemPrompt: "sys" } as never,
      undefined
    );

    expect(runtime.provider).toBe("official-agent");
    if (runtime.provider === "official-agent") {
      expect(runtime.hostId).toBe("ah_hk01");
      expect(runtime.wsUrl).toBe("wss://hk01.example.test/v1/ws");
      expect(runtime.token).toBe("dwgt_v1.payload.sig");
      expect("apiKey" in runtime).toBe(false);
      expect("gatewayUrl" in runtime).toBe(false);
    }
  });
});
