import { expect, it, vi } from "vitest";
import {
  createSiteToolAccess,
  querySiteTools,
  querySiteToolUsage
} from "./deepwrite-site-tools";
import { parseDeepWriteSiteOfficialQuota } from "./deepwrite-site-official-quota";

vi.mock("./deepwrite-public-data-config", () => ({
  DEEPWRITE_PUBLIC_DATA_API_BASE_URL: "https://site.example/v1/"
}));

const tools = [
  { id: "asr", unit: "second", per: 3600, priceMicros: 390000 },
  { id: "tts", unit: "character", per: 10000, priceMicros: 1500000 },
  { id: "search", unit: "call", per: 1000, priceMicros: 5000000 },
  { id: "fetch", unit: "call", per: 1000, priceMicros: 5000000 }
].map((m) => ({ ...m, provider: "deepseek", available: true }));

it("keeps the catalog public, pins units and never accepts a remote endpoint", async () => {
  const data = { version: "r1", currency: "CNY", tools };
  const catalog = await querySiteTools(async (url, init) => {
    expect(url).toBe("https://site.example/api/v1/public/tools");
    expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    return Response.json({
      ...data,
      baseUrl: "https://other.example",
      source_id: "secret"
    });
  });
  expect(catalog).toEqual(data);
  await expect(
    querySiteTools(async () =>
      Response.json({ ...data, tools: tools.map((m) => ({ ...m, per: 1 })) })
    )
  ).rejects.toThrow();
});

it("limits the key's receipts to typed billing metadata, without redirects", async () => {
  const row = {
    requestId: "req-1",
    meter: "search",
    quantity: 1,
    costMicros: 5000,
    createdAt: "2026-12-27T12:00:00.231Z",
    status: "succeeded"
  };
  const result = await querySiteToolUsage(
    "site-test-key",
    async (url, init) => {
      expect(url).toBe("https://site.example/v1/key/tools/usage?limit=100");
      expect(new Headers(init?.headers).get("Authorization")).toBe(
        "Bearer site-test-key"
      );
      expect(init?.redirect).toBe("error");
      return Response.json({
        items: [{ ...row, query: "private", api_key: "private" }]
      });
    }
  );
  expect(result.items).toEqual([row]);
  expect(
    parseDeepWriteSiteOfficialQuota({
      object: "api_key_quota",
      unlimited: true,
      used: "0",
      allowedTools: ["web"]
    }).allowedTools
  ).toEqual(["web"]);
});

it("invalidates every active and resolving request when the site key changes", async () => {
  let key: string | undefined = "old";
  const access = createSiteToolAccess(async () => key);
  await expect(access.resolve("asr", undefined)).rejects.toThrow();
  const asr = await access.resolve("asr", "r1");
  const tts = await access.resolve("tts", "r1");
  expect(asr.baseUrl).toBe("https://site.example/v1/tools");
  expect(tts.signal).toBe(asr.signal);
  const resolving = access.resolve("web", "r1");
  key = "new";
  access.invalidate();
  expect(asr.signal.aborted).toBe(true);
  await expect(resolving).rejects.toThrow();
  const next = await access.resolve("web", "r1");
  expect(next.apiKey).toBe("new");
  expect(next.signal.aborted).toBe(false);
  key = undefined;
  access.invalidate();
  expect(await access.hasKey()).toBe(false);
  await expect(access.resolve("asr", "r1")).rejects.toThrow();
});
