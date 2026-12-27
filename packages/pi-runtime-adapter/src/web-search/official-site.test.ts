import { describe, expect, it, vi } from "vitest";
import {
  createWebSearchSession,
  invalidateSiteWebSearch,
  WebSearchLimitError
} from "./session";
import {
  deferred,
  instantLimiter,
  runtimeConfig,
  TEST_KEY
} from "./test-support";
import { testWebSearchProvider } from "./test-search";

const config = runtimeConfig({
  providerId: "official-site",
  sitePriceVersion: "r1",
  siteKeyGeneration: 1,
  baseUrl: "https://site.example.test/v1/tools",
  perRunCallLimit: 2
});
const query = { query: "history", count: 3, question: "private question" };
const page = { url: "https://example.test/page" };
const success = () =>
  Response.json({ results: [{ ...page, title: "Result" }] });

describe("official site search and fetch", () => {
  it("reuses the request UUID on rate limits, not across calls, and shares budget and caches", async () => {
    const remote = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(success())
      .mockResolvedValueOnce(Response.json({ content: "Page" }))
      .mockResolvedValueOnce(success());
    const session = createWebSearchSession(config, {
      fetch: remote,
      limiter: instantLimiter(),
      sleep: async () => undefined
    });
    const [first, concurrent] = await Promise.all([
      session.search(query),
      session.search(query)
    ]);
    expect(first.hits[0]?.title).toBe("Result");
    expect(concurrent.cached).toBe(true);
    expect((await session.fetchPage(page)).page.content).toBe("Page");
    expect((await session.fetchPage(page)).cached).toBe(true);
    await expect(
      session.search({ ...query, query: "other" })
    ).rejects.toBeInstanceOf(WebSearchLimitError);
    await testWebSearchProvider(
      { ...config, query: "test" },
      { fetch: remote, signal: new AbortController().signal }
    );
    expect(remote.mock.calls.map(([url]) => url)).toEqual(
      ["search", "search", "fetch", "search"].map(
        (suffix) => `${config.baseUrl}/${suffix}`
      )
    );
    const ids = remote.mock.calls.map(([, init]) => {
      expect(init?.redirect).toBe("error");
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe(`Bearer ${TEST_KEY}`);
      expect(headers.get("X-Price-Version")).toBe("r1");
      expect(headers.get("Idempotency-Key")).toMatch(/^[a-f\d-]{36}$/u);
      return headers.get("Idempotency-Key");
    });
    expect(ids[0]).toBe(ids[1]);
    expect(new Set(ids).size).toBe(3);
    expect(JSON.parse(String(remote.mock.calls[0]![1]?.body))).toEqual({
      query: query.query,
      count: 3,
      need_content: false
    });
    expect(JSON.parse(String(remote.mock.calls[2]![1]?.body))).toEqual(page);
  });

  it.each([
    [401, "site_auth"],
    [402, "balance"],
    [403, "forbidden"],
    [409, "price_changed"],
    [502, "unavailable"],
    [504, "timeout"]
  ] as const)("never repeats or echoes HTTP %i", async (status, kind) => {
    const remote = vi.fn<typeof fetch>(async () =>
      Response.json({ error: { code: kind, message: TEST_KEY } }, { status })
    );
    const session = createWebSearchSession(config, {
      fetch: remote,
      limiter: instantLimiter(),
      sleep: async () => undefined
    });
    await expect(session.fetchPage(page)).rejects.toMatchObject({
      kind,
      message: kind
    });
    expect(remote).toHaveBeenCalledTimes(1);
  });

  it("does not repeat a request whose result was lost", async () => {
    const remote = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError(TEST_KEY));
    const session = createWebSearchSession(config, {
      fetch: remote,
      limiter: instantLimiter(),
      sleep: async () => undefined
    });
    await expect(session.search(query)).rejects.toMatchObject({
      message: "unavailable"
    });
    expect(remote).toHaveBeenCalledTimes(1);
  });

  it("revokes cached, pending, and delayed runs, but not the new key or direct runs", async () => {
    const response = deferred<Response>();
    const started = deferred<AbortSignal>();
    const remote = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(success())
      .mockImplementationOnce(async (_, init) => {
        started.resolve(init!.signal!);
        return response.promise;
      })
      .mockImplementation(async () => success());
    const options = { fetch: remote, limiter: instantLimiter() };
    const session = createWebSearchSession(config, options);
    await session.search(query);
    const pending = session.fetchPage(page);
    const signal = await started.promise;
    invalidateSiteWebSearch(1);
    expect(signal.aborted).toBe(true);
    response.resolve(Response.json({ content: "late" }));
    await expect(pending).rejects.toMatchObject({ kind: "site_key_changed" });
    await expect(session.search(query)).rejects.toMatchObject({
      kind: "site_key_changed"
    });
    await expect(
      createWebSearchSession(config, options).search(query)
    ).rejects.toMatchObject({ kind: "site_key_changed" });
    const next = createWebSearchSession(
      { ...config, siteKeyGeneration: 2, apiKey: "new" },
      options
    );
    invalidateSiteWebSearch(1);
    await expect(next.search(query)).resolves.toMatchObject({ cached: false });
    await expect(
      createWebSearchSession(runtimeConfig(), options).search(query)
    ).resolves.toMatchObject({ cached: false });
    expect(remote).toHaveBeenCalledTimes(4);
  });
});
