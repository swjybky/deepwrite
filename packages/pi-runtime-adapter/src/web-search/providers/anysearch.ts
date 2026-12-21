import { WEB_SEARCH_PROVIDERS } from "@deepwrite/contracts";
import { isRecord } from "@deepwrite/shared";
import {
  WebSearchProviderError,
  type WebFetchCapability,
  type WebSearchHit,
  type WebSearchProviderClient
} from "../types";
import { failureFor, httpUrl, requestJson } from "./http";

const SEARCH_PATH = "/v1/search";
const EXTRACT_PATH = "/v1/extract";
const SEARCH_RESPONSE_LIMIT_BYTES = 2 * 1024 * 1024;
const FETCH_RESPONSE_LIMIT_BYTES = 8 * 1024 * 1024;

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() : undefined;
}

function authHeaders(apiKey: string): Record<string, string> {
  const trimmed = apiKey.trim();
  return trimmed ? { authorization: `Bearer ${trimmed}` } : {};
}

function searchStatusFailure(response: Response): WebSearchProviderError {
  if (response.status === 403) return new WebSearchProviderError("auth", false);
  return failureFor(response);
}

function fetchStatusFailure(response: Response): WebSearchProviderError {
  if (response.status === 403)
    return new WebSearchProviderError("blocked", false);
  if (response.status === 404)
    return new WebSearchProviderError("no_content", false);
  if (response.status === 415 || response.status === 422)
    return new WebSearchProviderError("bad_request", false);
  return failureFor(response);
}

function toAnySearchHit(raw: unknown): WebSearchHit | undefined {
  if (!isRecord(raw)) return undefined;
  const title = text(raw.title);
  const url = typeof raw.url === "string" ? httpUrl(raw.url) : undefined;
  if (!title || !url) return undefined;
  const content = text(raw.content);
  const snippet = text(raw.snippet) || content || "";
  const summary = content || snippet;
  const publishedAt = text(raw.published_at);
  return {
    title,
    url,
    snippet,
    summary,
    ...(publishedAt && !Number.isNaN(Date.parse(publishedAt))
      ? { publishedAt: new Date(publishedAt).toISOString() }
      : {})
  };
}

export const anySearchWebFetch: WebFetchCapability = {
  maxQps: 2,
  async page(request, context) {
    if (request.url.length > WEB_SEARCH_PROVIDERS.anysearch.fetchUrlMaxChars)
      throw new WebSearchProviderError("bad_request", false);
    const body = await requestJson(
      EXTRACT_PATH,
      { url: request.url },
      context,
      {
        limitBytes: FETCH_RESPONSE_LIMIT_BYTES,
        headers: authHeaders(context.apiKey),
        statusFailure: fetchStatusFailure
      }
    );
    if (!isRecord(body))
      throw new WebSearchProviderError("invalid_response", false);
    if (typeof body.code === "number" && body.code !== 0)
      throw new WebSearchProviderError("unavailable", false);
    if (!isRecord(body.data) || typeof body.data.content !== "string")
      throw new WebSearchProviderError("invalid_response", false);
    const content = body.data.content.trim();
    if (!content) throw new WebSearchProviderError("no_content", false);
    return {
      title: typeof body.data.title === "string" ? body.data.title.trim() : "",
      url: request.url,
      content
    };
  }
};

export const anySearchWebSearchClient: WebSearchProviderClient = {
  id: "anysearch",
  maxQps: 2,
  fetch: anySearchWebFetch,
  queryHint: "使用简明的公开关键词或自然语言问题搜索。",
  async search(request, context) {
    const limit = WEB_SEARCH_PROVIDERS.anysearch.queryMaxChars;
    if (!request.query.trim() || [...request.query].length > limit)
      throw new WebSearchProviderError("bad_request", false);
    const count = Math.min(
      Math.max(1, request.count),
      WEB_SEARCH_PROVIDERS.anysearch.maxResultsCap
    );
    const body = await requestJson(
      SEARCH_PATH,
      {
        query: request.query,
        max_results: count
      },
      context,
      {
        limitBytes: SEARCH_RESPONSE_LIMIT_BYTES,
        headers: authHeaders(context.apiKey),
        statusFailure: searchStatusFailure
      }
    );
    if (!isRecord(body))
      throw new WebSearchProviderError("invalid_response", false);
    if (typeof body.code === "number" && body.code !== 0)
      throw new WebSearchProviderError("unavailable", false);
    if (!isRecord(body.data) || !Array.isArray(body.data.results))
      throw new WebSearchProviderError("invalid_response", false);
    return body.data.results
      .flatMap((raw: unknown) => toAnySearchHit(raw) ?? [])
      .slice(0, count);
  }
};
