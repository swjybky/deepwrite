import { WEB_SEARCH_PROVIDERS } from "@deepwrite/contracts";
import { describe, expect, it, vi } from "vitest";
import { anySearchWebSearchClient } from "./providers/anysearch";
import { createWebSearchSession } from "./session";
import { instantLimiter, runtimeConfig, TEST_KEY } from "./test-support";
import {
  WebSearchProviderError,
  type WebFetchRequest,
  type WebSearchFailureKind
} from "./types";

const PAGE = "https://example.test/article";
const BASE_URL = "https://search.example.test";

const RAW = {
  title: " AnySearch Guide ",
  url: "https://example.test/anysearch-guide",
  snippet: " 公开网页摘要内容 ",
  content: " 完整网页正文摘要 ",
  published_at: "2026-06-01T08:00:00+08:00",
  extra: true
};

function search(
  respond: (url: string, init: RequestInit) => Response | Promise<Response>,
  request = { query: "anysearch api", count: 5 },
  options: { apiKey?: string; baseUrl?: string } = {}
) {
  const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) =>
    respond(String(url), init!)
  );
  const result = anySearchWebSearchClient.search(request, {
    apiKey: options.apiKey ?? TEST_KEY,
    baseUrl: options.baseUrl ?? BASE_URL,
    fetch: fetchMock as unknown as typeof fetch,
    signal: new AbortController().signal
  });
  return { result, fetchMock };
}

function read(
  respond: (url: string, init: RequestInit) => Response | Promise<Response>,
  request: WebFetchRequest = { url: PAGE },
  options: { apiKey?: string; baseUrl?: string } = {}
) {
  const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) =>
    respond(String(url), init!)
  );
  const result = anySearchWebSearchClient.fetch!.page(request, {
    apiKey: options.apiKey ?? TEST_KEY,
    baseUrl: options.baseUrl ?? BASE_URL,
    fetch: fetchMock as unknown as typeof fetch,
    signal: new AbortController().signal
  });
  return { result, fetchMock };
}

async function searchFailureOf(
  response: Response
): Promise<WebSearchProviderError> {
  const error = await search(() => response).result.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(WebSearchProviderError);
  return error as WebSearchProviderError;
}

async function fetchFailureOf(
  response: Response
): Promise<WebSearchProviderError> {
  const error = await read(() => response).result.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(WebSearchProviderError);
  return error as WebSearchProviderError;
}

describe("AnySearch search client", () => {
  it("posts /v1/search with Bearer auth when an API key is provided and clamps max_results", async () => {
    expect(anySearchWebSearchClient.maxQps).toBe(2);
    const { result, fetchMock } = search(
      () =>
        Response.json({ code: 0, message: "success", data: { results: [] } }),
      { query: "anysearch api", count: 25 },
      { baseUrl: `${BASE_URL}/` }
    );
    await result;
    const [rawUrl, init] = fetchMock.mock.calls[0]!;
    expect(rawUrl).toBe(`${BASE_URL}/v1/search`);
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      authorization: `Bearer ${TEST_KEY}`,
      "content-type": "application/json"
    });
    expect(JSON.parse(init!.body as string)).toEqual({
      query: "anysearch api",
      max_results: 10
    });
  });

  it("omits Authorization header when apiKey is empty", async () => {
    const { result, fetchMock } = search(
      () => Response.json({ code: 0, data: { results: [] } }),
      { query: "anonymous query", count: 3 },
      { apiKey: "" }
    );
    await result;
    const [, init] = fetchMock.mock.calls[0]!;
    expect(init?.headers).toEqual({
      "content-type": "application/json"
    });
    expect(init?.headers).not.toHaveProperty("authorization");
  });

  it("maps hits, filters invalid entries, normalizes published_at, and slices to count", async () => {
    const hits = await search(
      () =>
        Response.json({
          code: 0,
          message: "success",
          data: {
            results: [
              RAW,
              { ...RAW, url: "javascript:alert(1)" },
              { title: "   ", url: "https://example.test/empty-title" },
              {
                title: "Content fallback hit",
                url: "http://example.test/two",
                content: "  正文回退摘要  ",
                published_at: "not-a-date"
              },
              {
                title: "Third hit",
                url: "https://example.test/three",
                snippet: "第三条摘要"
              }
            ]
          }
        }),
      { query: "anysearch", count: 2 }
    ).result;
    expect(hits).toEqual([
      {
        title: "AnySearch Guide",
        url: "https://example.test/anysearch-guide",
        snippet: "公开网页摘要内容",
        summary: "完整网页正文摘要",
        publishedAt: "2026-06-01T00:00:00.000Z"
      },
      {
        title: "Content fallback hit",
        url: "http://example.test/two",
        snippet: "正文回退摘要",
        summary: "正文回退摘要"
      }
    ]);
  });

  it("refuses empty or over-long queries without sending a request", async () => {
    for (const query of ["   ", "字".repeat(401)]) {
      const { result, fetchMock } = search(
        () => Response.json({ code: 0, data: { results: [] } }),
        { query, count: 5 }
      );
      await expect(result).rejects.toMatchObject({ kind: "bad_request" });
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it("rejects non-zero code, invalid payloads, and oversized responses without leaking details", async () => {
    const nonZero = await searchFailureOf(
      Response.json({ code: -1, message: `secret ${TEST_KEY} failure` })
    );
    expect(nonZero).toMatchObject({ kind: "unavailable", retryable: false });
    expect(JSON.stringify(nonZero)).not.toContain(TEST_KEY);
    expect(nonZero.message).toBe("unavailable");

    expect(
      await searchFailureOf(Response.json({ code: 0, data: {} }))
    ).toMatchObject({ kind: "invalid_response", retryable: false });

    const oversized = new Response("{}", {
      headers: { "content-length": String(3 * 1024 * 1024) }
    });
    expect(await searchFailureOf(oversized)).toMatchObject({
      kind: "invalid_response",
      retryable: false
    });
  });

  it.each([
    [400, "bad_request", false],
    [401, "auth", false],
    [402, "balance", false],
    [403, "auth", false],
    [429, "rate_limit", true],
    [408, "timeout", true],
    [504, "timeout", true],
    [500, "unavailable", true],
    [502, "unavailable", true]
  ] as [number, WebSearchFailureKind, boolean][])(
    "maps search HTTP %i to %s without leaking key or body",
    async (status, kind, retryable) => {
      const error = await searchFailureOf(
        new Response(
          JSON.stringify({ message: `secret ${TEST_KEY} server detail` }),
          { status }
        )
      );
      expect(error).toMatchObject({ kind, retryable });
      expect(JSON.stringify(error)).not.toContain(TEST_KEY);
      expect(error.message).toBe(kind);
    }
  );
});

describe("AnySearch fetch client", () => {
  it("posts /v1/extract with strict { url } payload and optional Bearer auth", async () => {
    expect(anySearchWebSearchClient.fetch).toMatchObject({ maxQps: 2 });
    const withKey = read(() =>
      Response.json({
        code: 0,
        message: "success",
        data: {
          url: PAGE,
          title: "  页面标题  ",
          content: "\n# 正文\n\n内容\n"
        }
      })
    );
    await expect(withKey.result).resolves.toEqual({
      title: "页面标题",
      url: PAGE,
      content: "# 正文\n\n内容"
    });
    const [url, init] = withKey.fetchMock.mock.calls[0]!;
    expect(url).toBe(`${BASE_URL}/v1/extract`);
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      authorization: `Bearer ${TEST_KEY}`,
      "content-type": "application/json"
    });
    expect(JSON.parse(init!.body as string)).toEqual({ url: PAGE });

    const anonymous = read(
      () =>
        Response.json({
          code: 0,
          data: { url: PAGE, title: "Anon", content: "正文" }
        }),
      { url: PAGE },
      { apiKey: "" }
    );
    await expect(anonymous.result).resolves.toEqual({
      title: "Anon",
      url: PAGE,
      content: "正文"
    });
    expect(anonymous.fetchMock.mock.calls[0]![1]?.headers).toEqual({
      "content-type": "application/json"
    });
  });

  it("handles blank content, non-zero code, invalid payloads, over-long URLs, and oversized responses", async () => {
    expect(
      await fetchFailureOf(
        Response.json({
          code: 0,
          data: { url: PAGE, title: "t", content: "   " }
        })
      )
    ).toMatchObject({ kind: "no_content", retryable: false });

    const nonZero = await fetchFailureOf(
      Response.json({ code: -1, message: `secret ${TEST_KEY} extract error` })
    );
    expect(nonZero).toMatchObject({ kind: "unavailable", retryable: false });
    expect(JSON.stringify(nonZero)).not.toContain(TEST_KEY);

    expect(
      await fetchFailureOf(
        Response.json({ code: 0, data: { url: PAGE, title: "t" } })
      )
    ).toMatchObject({ kind: "invalid_response", retryable: false });

    const tooLongUrl = `https://example.test/${"a".repeat(8192)}`;
    const { result, fetchMock } = read(() => Response.json({}), {
      url: tooLongUrl
    });
    await expect(result).rejects.toMatchObject({ kind: "bad_request" });
    expect(fetchMock).not.toHaveBeenCalled();

    const oversized = new Response("{}", {
      headers: { "content-length": String(9 * 1024 * 1024) }
    });
    expect(await fetchFailureOf(oversized)).toMatchObject({
      kind: "invalid_response",
      retryable: false
    });
  });

  it.each([
    [400, "bad_request", false],
    [401, "auth", false],
    [402, "balance", false],
    [403, "blocked", false],
    [404, "no_content", false],
    [415, "bad_request", false],
    [422, "bad_request", false],
    [429, "rate_limit", true],
    [500, "unavailable", true]
  ] as [number, WebSearchFailureKind, boolean][])(
    "maps fetch HTTP %i to %s without leaking key or body",
    async (status, kind, retryable) => {
      const error = await fetchFailureOf(
        new Response(JSON.stringify({ message: `secret ${TEST_KEY}` }), {
          status
        })
      );
      expect(error).toMatchObject({ kind, retryable });
      expect(JSON.stringify(error)).not.toContain(TEST_KEY);
      expect(error.message).toBe(kind);
    }
  );
});

describe("AnySearch keyless session", () => {
  it("supports search and fetch without an API key", async () => {
    const fetchMock = vi.fn(async (url: string | URL, _init?: RequestInit) => {
      const href = String(url);
      if (href.endsWith("/v1/search")) {
        return Response.json({
          code: 0,
          data: {
            results: [{ title: "首页", url: PAGE, snippet: "摘要" }]
          }
        });
      }
      return Response.json({
        code: 0,
        data: { url: PAGE, title: "首页", content: "# 正文" }
      });
    });
    const session = createWebSearchSession(
      runtimeConfig({
        providerId: "anysearch",
        baseUrl: WEB_SEARCH_PROVIDERS.anysearch.defaultBaseUrl,
        apiKey: ""
      }),
      {
        fetch: fetchMock as unknown as typeof fetch,
        limiter: instantLimiter()
      }
    );
    expect(session.canFetch).toBe(true);
    expect(session.maxResults).toBe(8);

    const searchOutcome = await session.search({ query: "测试", count: 5 });
    expect(searchOutcome.hits).toHaveLength(1);
    const fetchOutcome = await session.fetchPage({ url: PAGE });
    expect(fetchOutcome.page).toMatchObject({
      title: "首页",
      url: PAGE,
      content: "# 正文"
    });
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.headers).not.toHaveProperty("authorization");
    }
  });
});
