import { describe, expect, it, vi } from "vitest";
import {
  OfficialAgentSessionTokenCache,
  SESSION_TOKEN_REFRESH_MARGIN_MS,
  deepWriteSiteAgentBaseUrl,
  deleteSiteAgentHostProject,
  fetchSiteAgentOverview,
  issueSiteAgentSessionToken,
  issueSiteModelSession,
  listSiteAgentHostProjects,
  listSiteAgentTransfers,
  setSiteAgentPreferredHost,
  transferSiteAgentQuota,
  type SiteAgentFetcher
} from "./deepwrite-site-agent-api";
import { OfficialAgentConfigError } from "./official-agent-store";

const BASE_URL = "https://api.deepwrite.test";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

describe("deepwrite-site-agent-api", () => {
  it("resolves /v1/site/agent base URL cleanly from root or /v1 base", () => {
    expect(deepWriteSiteAgentBaseUrl("https://api.deepwrite.test")).toBe(
      "https://api.deepwrite.test/v1/site/agent"
    );
    expect(deepWriteSiteAgentBaseUrl("https://api.deepwrite.test/v1/")).toBe(
      "https://api.deepwrite.test/v1/site/agent"
    );
  });

  it("issues uncached, model-bound CNY tickets with affinity and cumulative host exclusions", async () => {
    const input = {
      publicModelId: "site:writer/4",
      workId: "short:abc",
      dwSessionId: "sess-1",
      excludeHostIds: ["a", "b"]
    };
    const data = {
      host_id: "c",
      host_name: "C",
      ws_url: "wss://relay.example.test/v1/site/agent/hosts/c/ws",
      token: "dwgt_v1.fixture.signature",
      expires_at: new Date(Date.now() + 900000).toISOString(),
      public_model_id: input.publicModelId,
      upstream_model_id: "locked-4",
      has_fallback_hosts: false,
      routing_reason: "affinity_work",
      max_tenant_concurrent_runs: 2,
      queue_timeout_seconds: 300
    };
    const fetcher = vi.fn<SiteAgentFetcher>(async (url, init) => {
      expect(url).toBe(
        `${BASE_URL}/v1/site/models/site%3Awriter%2F4/agent-session`
      );
      expect(init?.method).toBe("POST");
      expect(new Headers(init?.headers).get("authorization")).toBe(
        "Bearer fixture-key"
      );
      expect(JSON.parse(String(init?.body))).toEqual({
        work_id: input.workId,
        dw_session_id: input.dwSessionId,
        exclude_host_ids: ["a", "b"]
      });
      return jsonResponse({ data });
    });
    const issue = () =>
      issueSiteModelSession("fixture-key", input, {
        baseUrl: BASE_URL,
        fetcher
      });
    await expect(issue()).resolves.toMatchObject({
      hostId: "c",
      wsUrl: data.ws_url,
      publicModelId: input.publicModelId,
      upstreamModelId: "locked-4",
      hasFallbackHosts: false,
      queueTimeoutSeconds: 300
    });
    for (const change of [
      { public_model_id: "wrong" },
      { host_id: "a" },
      { upstream_model_id: "" },
      { ws_url: "ws://untrusted.test/request" },
      { ws_url: "not a url" }
    ]) {
      fetcher.mockResolvedValueOnce(
        jsonResponse({ data: { ...data, ...change } })
      );
      await expect(issue()).rejects.toMatchObject({
        code: "session_token_failed"
      });
    }
    fetcher.mockResolvedValueOnce(
      jsonResponse(
        {
          error: { code: "site_insufficient_balance", message: "Transfer USD" }
        },
        402
      )
    );
    await expect(issue()).rejects.toMatchObject({
      code: "site_insufficient_balance",
      message: expect.stringContaining("人民币")
    });
    fetcher.mockClear();
    await expect(
      issueSiteModelSession(
        "fixture-key",
        { ...input, workId: "../../work" },
        { baseUrl: BASE_URL, fetcher }
      )
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps the ticket deadline active while reading response data", async () => {
    vi.useFakeTimers();
    try {
      const request = issueSiteAgentSessionToken("fixture-key", "host", {
        baseUrl: BASE_URL,
        fetcher: async (_url, init) =>
          new Response(
            new ReadableStream({
              start(controller) {
                init?.signal?.addEventListener("abort", () => {
                  controller.error(new DOMException("Aborted", "AbortError"));
                });
              }
            })
          )
      });
      const rejection = expect(request).rejects.toMatchObject({
        code: "site_unavailable",
        message: expect.stringContaining("超时")
      });
      await vi.advanceTimersByTimeAsync(15_000);
      await rejection;
    } finally {
      vi.useRealTimers();
    }
  });

  it("retains ticket failure reason without exposing credentials", async () => {
    const apiKey = "fixture-api-key";
    const error = await issueSiteAgentSessionToken(apiKey, "host", {
      baseUrl: BASE_URL,
      fetcher: async () =>
        jsonResponse(
          {
            error: {
              code: "session_token_failed",
              message: `HTTP 403 for ${apiKey}, wss://user:password@node.test/ws?token=secret`
            }
          },
          403
        )
    }).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(OfficialAgentConfigError);
    const message = (error as Error).message;
    expect(message).toContain("HTTP 403");
    expect(message).toContain("node.test");
    for (const value of [apiKey, "user:", "password@", "token=secret"]) {
      expect(message).not.toContain(value);
    }
  });

  it("maps overview, transfer, transfers list, host preference, and project endpoints verbatim", async () => {
    const requests: Array<{ method: string; path: string; body?: unknown }> =
      [];
    const fetcher: SiteAgentFetcher = async (input, init) => {
      const url = new URL(input);
      requests.push({
        method: init?.method ?? "GET",
        path: `${url.pathname}${url.search}`,
        ...(init?.body ? { body: JSON.parse(String(init.body)) } : {})
      });
      if (url.pathname === "/v1/site/agent/overview") {
        return jsonResponse({
          data: {
            queried_at: "2026-12-03T12:00:00Z",
            tenant_id: "key_1",
            key_name: "主力 Key",
            model_quota: {
              currency: "CNY",
              status: "active",
              unlimited: false,
              total: "100",
              used: "20",
              remaining: "80"
            },
            agent_wallet: {
              currency: "USD",
              status: "active",
              total_credited: "5",
              used: "1",
              reserved: "0.2",
              available: "3.8",
              debt: "0",
              last_selected_host_id: "ah_hk01"
            },
            transfer_policy: {
              enabled: true,
              cny_per_usd: "7.2",
              cny_per_usd_micros: 7_200_000,
              min_transfer_cny: "1",
              max_transfer_cny: "10000",
              min_start_balance_usd: "0.01"
            },
            hosts: []
          }
        });
      }
      if (url.pathname === "/v1/site/agent/transfer") {
        return jsonResponse({
          data: {
            transfer_id: "atr_1",
            idempotency_key: "idem_1",
            cny_deducted: "7.2",
            usd_credited: "1",
            cny_per_usd: "7.2",
            model_quota: {
              currency: "CNY",
              status: "active",
              unlimited: false,
              total: "92.8",
              used: "20",
              remaining: "72.8"
            },
            agent_wallet: {
              currency: "USD",
              status: "active",
              total_credited: "6",
              used: "1",
              reserved: "0.2",
              available: "4.8",
              debt: "0",
              last_selected_host_id: "ah_hk01"
            }
          }
        });
      }
      if (url.pathname === "/v1/site/agent/transfers") {
        return jsonResponse({
          data: {
            items: [
              {
                transfer_id: "atr_1",
                idempotency_key: "idem_1",
                cny_deducted: "7.2",
                cny_micros: 7_200_000,
                usd_credited: "1",
                usd_micros: 1_000_000,
                cny_per_usd: "7.2",
                created_at: "2026-12-03T12:01:00.000Z"
              }
            ],
            next_before: null
          }
        });
      }
      if (url.pathname === "/v1/site/agent/preferences/host") {
        return jsonResponse({ data: { host_id: "ah_hk01" } });
      }
      if (url.pathname === "/v1/site/agent/hosts/ah_hk01/projects") {
        return jsonResponse({
          data: {
            host_id: "ah_hk01",
            current_count: 1,
            max_projects_per_user: 5,
            projects: [
              {
                work_id: "work-1",
                storage_bytes: 2048,
                last_synced_at: "2026-12-03T12:00:00Z",
                active_run: false
              }
            ]
          }
        });
      }
      if (url.pathname === "/v1/site/agent/hosts/ah_hk01/projects/work-1") {
        return jsonResponse({
          data: {
            deleted: true,
            work_id: "work-1",
            current_count: 0,
            max_projects_per_user: 5
          }
        });
      }
      return jsonResponse({ error: { code: "not_found" } }, 404);
    };

    const { overview } = await fetchSiteAgentOverview("dw_sk_1", {
      fetcher,
      baseUrl: BASE_URL
    });
    expect(overview.agentWallet.available).toBe("3.8");

    const transferred = await transferSiteAgentQuota(
      "dw_sk_1",
      { amountCny: "7.2", idempotencyKey: "idem_1" },
      { fetcher, baseUrl: BASE_URL }
    );
    expect(transferred.usdCredited).toBe("1");

    const history = await listSiteAgentTransfers(
      "dw_sk_1",
      { limit: 10 },
      { fetcher, baseUrl: BASE_URL }
    );
    expect(history.items).toHaveLength(1);

    const pref = await setSiteAgentPreferredHost("dw_sk_1", "ah_hk01", {
      fetcher,
      baseUrl: BASE_URL
    });
    expect(pref.hostId).toBe("ah_hk01");

    const listed = await listSiteAgentHostProjects("dw_sk_1", "ah_hk01", {
      fetcher,
      baseUrl: BASE_URL
    });
    expect(listed.currentCount).toBe(1);

    const deleted = await deleteSiteAgentHostProject(
      "dw_sk_1",
      "ah_hk01",
      "work-1",
      { fetcher, baseUrl: BASE_URL }
    );
    expect(deleted.deleted).toBe(true);
    expect(deleted.currentCount).toBe(0);

    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      "GET /v1/site/agent/overview",
      "POST /v1/site/agent/transfer",
      "GET /v1/site/agent/transfers?limit=10",
      "PUT /v1/site/agent/preferences/host",
      "GET /v1/site/agent/hosts/ah_hk01/projects",
      "DELETE /v1/site/agent/hosts/ah_hk01/projects/work-1"
    ]);
  });

  it("caches dwgt_v1 tickets, coalesces concurrent requests, and renews within 120s of expiry", async () => {
    let nowMs = Date.parse("2026-12-03T12:00:00Z");
    let issuedCount = 0;
    const fetcher = vi.fn<SiteAgentFetcher>(async () => {
      issuedCount += 1;
      return jsonResponse({
        data: {
          host_id: "ah_hk01",
          host_name: "香港 01",
          ws_url: "wss://hk01.example.test/v1/ws",
          token: `dwgt_v1.p${issuedCount}.sig`,
          expires_at: new Date(nowMs + 15 * 60_000).toISOString(),
          max_tenant_concurrent_runs: 2,
          max_projects_per_user: 5,
          queue_timeout_seconds: 300
        }
      });
    });

    const cache = new OfficialAgentSessionTokenCache(() => nowMs);
    const [t1, t2] = await Promise.all([
      cache.getOrIssue("dw_sk_1", "ah_hk01", { fetcher, baseUrl: BASE_URL }),
      cache.getOrIssue("dw_sk_1", "ah_hk01", { fetcher, baseUrl: BASE_URL })
    ]);
    expect(t1.token).toBe("dwgt_v1.p1.sig");
    expect(t2.token).toBe("dwgt_v1.p1.sig");
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Still fresh (> 120s remaining) -> cache hit
    nowMs += 10 * 60_000;
    const t3 = await cache.getOrIssue("dw_sk_1", "ah_hk01", {
      fetcher,
      baseUrl: BASE_URL
    });
    expect(t3.token).toBe("dwgt_v1.p1.sig");
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Enter < 120s renewal window -> automatically renews
    nowMs += 5 * 60_000 - SESSION_TOKEN_REFRESH_MARGIN_MS + 1_000;
    const t4 = await cache.getOrIssue("dw_sk_1", "ah_hk01", {
      fetcher,
      baseUrl: BASE_URL
    });
    expect(t4.token).toBe("dwgt_v1.p2.sig");
    expect(fetcher).toHaveBeenCalledTimes(2);

    // API key change invalidates previous key's ticket automatically
    const t5 = await cache.getOrIssue("dw_sk_other", "ah_hk01", {
      fetcher,
      baseUrl: BASE_URL
    });
    expect(t5.token).toBe("dwgt_v1.p3.sig");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("does not invent model prices or a display rate when the overview omits them", async () => {
    const { overview } = await fetchSiteAgentOverview("dw_sk_test", {
      baseUrl: BASE_URL,
      fetcher: async () =>
        jsonResponse({
          data: {
            tenant_id: "key_test",
            hosts: [
              {
                id: "host",
                name: "host",
                public_ws_url: "wss://example.test/ws",
                models: [
                  { id: "writer", pricing_usd_per_million: { output: "0" } }
                ]
              }
            ]
          }
        })
    });
    expect(overview.transferPolicy.cnyPerUsdMicros).toBeUndefined();
    expect(overview.transferPolicy.cnyPerUsd).toBe("");
    expect(overview.hosts[0]?.models[0]?.pricingUsdPerMillion).toMatchObject({
      input: "",
      output: "0"
    });
  });

  it("normalizes host models when thoughtLevels is omitted by the server", async () => {
    const fetcher: SiteAgentFetcher = async () =>
      jsonResponse({
        data: {
          queried_at: "2026-12-04T08:00:00Z",
          tenant_id: "key_1",
          key_name: "主力 Key",
          model_quota: {
            currency: "CNY",
            status: "active",
            unlimited: false,
            total: "45",
            used: "12",
            remaining: "33"
          },
          agent_wallet: {
            currency: "USD",
            status: "active",
            total_credited: "0",
            used: "0",
            reserved: "0",
            available: "0",
            debt: "0",
            last_selected_host_id: "ah_us01"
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
              id: "ah_us01",
              name: "美国节点001",
              region: "US001",
              description: "US host",
              public_ws_url: "ws://38.55.133.112:8787/v1/ws",
              health_status: "online",
              maintenance_mode: false,
              selectable: true,
              active_runs: 0,
              max_concurrent_runs: 20,
              queued_runs: 0,
              max_queue_size: 50,
              max_tenant_concurrent_runs: 3,
              queue_timeout_seconds: 300,
              max_projects_per_user: 14,
              models: [
                {
                  id: "gemini-4-neon",
                  name: "Gemini 4 Neon",
                  thoughtLevels: [{ id: "high", name: "High" }],
                  defaultThoughtLevel: "high",
                  priced: true
                },
                {
                  id: "gemini-pro-orchestrator-neon",
                  name: "Orchestrator (Neon)",
                  priced: true
                }
              ]
            }
          ]
        }
      });

    const { overview } = await fetchSiteAgentOverview("dw_sk_1", {
      fetcher,
      baseUrl: BASE_URL
    });
    expect(overview.hosts[0]?.models).toEqual([
      {
        id: "gemini-4-neon",
        name: "Gemini 4 Neon",
        thoughtLevels: [{ id: "high", name: "High" }],
        defaultThoughtLevel: "high",
        priced: true
      },
      {
        id: "gemini-pro-orchestrator-neon",
        name: "Orchestrator (Neon)",
        thoughtLevels: [],
        priced: true
      }
    ]);
  });

  it("maps structured error codes cleanly to OfficialAgentConfigError", async () => {
    const fetcher: SiteAgentFetcher = async () =>
      jsonResponse(
        { error: { code: "insufficient_model_balance", message: "余额不足" } },
        409
      );

    await expect(
      transferSiteAgentQuota(
        "dw_sk_1",
        { amountCny: "50", idempotencyKey: "k1" },
        { fetcher, baseUrl: BASE_URL }
      )
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof OfficialAgentConfigError &&
        err.code === "insufficient_model_balance"
    );
  });
});
