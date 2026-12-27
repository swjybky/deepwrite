import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { isWebSearchUsable } from "@deepwrite/contracts";
import { SEARCH_KEY, settingsInput, setup } from "./web-search.test-support";

const providerId = "official-site" as const;
const site = settingsInput({
  activeProviderId: providerId,
  sitePriceVersion: "r1",
  profiles: [{ providerId, maxResults: 6 }]
});
const apiKey = "invalid-site-key";
const baseUrl = "https://site.example.test/v1/tools";

function siteAccess() {
  const key = new AbortController();
  return {
    key,
    hasKey: vi.fn(async () => true),
    resolve: vi.fn(async () => ({ apiKey, baseUrl, signal: key.signal }))
  };
}

it("keeps private settings independent and resolves the selected site in Main without storing a second key", async () => {
  const siteTools = siteAccess();
  const { root, service, create } = await setup({ siteTools });
  const direct = settingsInput({
    profiles: [
      {
        providerId: "deepseek",
        maxResults: 9,
        apiKey: SEARCH_KEY,
        baseUrl: "https://private.example.test"
      }
    ]
  });
  const initial = await service.saveSettings(direct);
  expect(
    initial.profiles.find((p) => p.providerId === providerId)?.maxResults
  ).toBe(9);
  await expect(
    service.saveSettings(
      settingsInput({ activeProviderId: providerId, profiles: [] })
    )
  ).rejects.toThrow("价格");
  const saved = await service.saveSettings({ ...site, enabled: false });
  expect(
    saved.profiles.find((profile) => profile.providerId === providerId)
  ).toEqual({ providerId, maxResults: 6, hasApiKey: true });
  expect(isWebSearchUsable(saved)).toBe(false);
  expect(await service.resolveRuntime()).toBeUndefined();
  expect(siteTools.resolve).not.toHaveBeenCalled();
  expect(isWebSearchUsable(await service.setEnabled(true))).toBe(true);
  const file = join(root, "config/web-search.json");
  const json = await readFile(file, "utf8");
  for (const text of [JSON.stringify(saved), json]) {
    expect(text).not.toContain(apiKey);
    expect(text).not.toContain(baseUrl);
  }
  const tampered = JSON.parse(json);
  tampered.settings.profiles.find(
    (profile: { providerId: string }) => profile.providerId === providerId
  ).baseUrl = "https://attacker.example.test";
  tampered.encryptedApiKeys[providerId] = "junk";
  await writeFile(file, JSON.stringify(tampered));
  const reopened = create();
  expect(await reopened.resolveRuntime()).toMatchObject({
    providerId,
    baseUrl,
    apiKey,
    sitePriceVersion: "r1",
    maxResults: 6
  });
  expect(siteTools.resolve).toHaveBeenCalledWith("web", "r1");
  await reopened.saveSettings(settingsInput({ profiles: [] }));
  expect(await reopened.resolveRuntime()).toMatchObject({
    providerId: "deepseek",
    apiKey: SEARCH_KEY,
    maxResults: 9,
    baseUrl: "https://private.example.test"
  });
  expect(await readFile(file, "utf8")).not.toContain("attacker");
});

it("refuses site credential overrides and never falls back to private credentials when the site is unavailable", async () => {
  const siteTools = siteAccess();
  const tester = vi.fn(async () => ({ resultCount: 0, samples: [] }));
  const { service, warnings } = await setup({ siteTools, tester });
  await service.saveSettings(settingsInput());
  await service.saveSettings(site);
  for (const extra of [
    { baseUrl: "https://attacker.example.test" },
    { apiKey: SEARCH_KEY }
  ]) {
    await expect(
      service.saveSettings({
        ...site,
        profiles: [{ providerId, maxResults: 6, ...extra }]
      })
    ).rejects.toThrow();
    await expect(service.test({ providerId, ...extra })).rejects.toThrow();
  }
  await expect(
    service.importKey({ providerId, sourceModelId: "private" })
  ).rejects.toThrow("不支持");
  expect(siteTools.resolve).not.toHaveBeenCalled();
  siteTools.resolve.mockRejectedValue(new Error(apiKey));
  expect(await service.resolveRuntime()).toBeUndefined();
  await expect(service.test({ providerId })).rejects.toThrow("请检查官方小站");
  expect(warnings.join()).not.toContain(apiKey);
  expect(tester).not.toHaveBeenCalled();
  expect((await service.getSettings()).activeProviderId).toBe(providerId);
});

it("aborts in-flight tests, rejects late replies and revokes all runs of the same key once", async () => {
  const siteTools = siteAccess();
  const onSiteKeyInvalidated = vi.fn();
  const tester = vi.fn(async ({ signal }: { signal: AbortSignal }) => {
    siteTools.key.abort();
    expect(signal.aborted).toBe(true);
    return { resultCount: 1, samples: [] };
  });
  const { service } = await setup({ siteTools, tester, onSiteKeyInvalidated });
  await service.saveSettings(site);
  const first = await service.resolveRuntime();
  expect(first?.siteKeyGeneration).toBe(1);
  expect((await service.resolveRuntime())?.siteKeyGeneration).toBe(
    first!.siteKeyGeneration
  );
  await expect(service.test({ providerId })).rejects.toThrow();
  expect(tester).toHaveBeenCalledWith(
    expect.objectContaining({ baseUrl, apiKey, sitePriceVersion: "r1" })
  );
  expect(onSiteKeyInvalidated).toHaveBeenCalledExactlyOnceWith(1);
  siteTools.resolve.mockResolvedValue({
    apiKey: "other",
    baseUrl,
    signal: new AbortController().signal
  });
  expect((await service.resolveRuntime())?.siteKeyGeneration).toBe(2);
});
