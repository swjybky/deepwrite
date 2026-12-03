import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CommandEnvelopeSchema,
  WebSearchKeyImportCandidatesSchema,
  WebSearchSettingsSchema,
  WebSearchTestResultSchema
} from "@deepwrite/contracts";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("../../preload/invoke", () => ({
  invokeCommand: invoke,
  browserId: () => "web_search_command_test"
}));
import { webSearch } from "../../preload/web-search-api";

const settings = {
  enabled: true,
  activeProviderId: "deepseek",
  perRunCallLimit: 20,
  profiles: [{ providerId: "deepseek", maxResults: 8, hasApiKey: true }]
};

describe("web search preload and Main contract boundary", () => {
  beforeEach(() => invoke.mockReset());

  it("rejects secret-bearing settings responses at the Main contract schema", () => {
    expect(
      WebSearchSettingsSchema.safeParse({
        ...settings,
        profiles: [{ ...settings.profiles[0], apiKey: "invalid-placeholder" }]
      }).success
    ).toBe(false);
    expect(
      WebSearchKeyImportCandidatesSchema.safeParse({
        hasCurrentKey: false,
        candidates: [
          {
            sourceModelId: "m_chat",
            keyHint: "…a1b2",
            models: [{ id: "m_chat", label: "模型" }],
            matchesCurrentKey: false,
            apiKey: "invalid-placeholder"
          }
        ]
      }).success
    ).toBe(false);
    expect(
      WebSearchTestResultSchema.safeParse({
        resultCount: 1,
        elapsedMs: 5,
        samples: [{ title: "结果", url: "javascript:alert(1)" }]
      }).success
    ).toBe(false);
  });

  it("sends valid settings and returns public fields", async () => {
    invoke.mockResolvedValue(settings);
    const saved = await webSearch.saveSettings({
      enabled: true,
      activeProviderId: "deepseek",
      perRunCallLimit: 20,
      profiles: [
        { providerId: "deepseek", maxResults: 8, apiKey: "invalid-test-key" }
      ]
    });
    const sent = invoke.mock.calls[0]![0];
    expect(CommandEnvelopeSchema.safeParse(sent).success).toBe(true);
    expect(sent).toMatchObject({ type: "webSearch.saveSettings" });
    expect(saved.profiles[0]).not.toHaveProperty("apiKey");
  });

  it("rejects invalid requests at the Main boundary", async () => {
    invoke.mockResolvedValue(settings);
    await webSearch.saveSettings({
      enabled: true,
      activeProviderId: "deepseek",
      perRunCallLimit: 500,
      profiles: []
    });
    expect(
      CommandEnvelopeSchema.safeParse(invoke.mock.lastCall?.[0]).success
    ).toBe(false);

    await webSearch.test({ providerId: "deepseek", query: " " });
    expect(
      CommandEnvelopeSchema.safeParse(invoke.mock.lastCall?.[0]).success
    ).toBe(false);

    await webSearch.importKey({
      providerId: "unknown",
      sourceModelId: "m"
    } as never);
    expect(
      CommandEnvelopeSchema.safeParse(invoke.mock.lastCall?.[0]).success
    ).toBe(false);
  });

  it("routes setEnabled and importKey commands with valid envelopes", async () => {
    invoke.mockResolvedValue(settings);
    await webSearch.setEnabled({ enabled: false });
    await webSearch.importKey({ providerId: "deepseek", sourceModelId: "m" });
    expect(invoke.mock.calls.map(([command]) => command.type)).toEqual([
      "webSearch.setEnabled",
      "webSearch.importKey"
    ]);
    for (const [command] of invoke.mock.calls) {
      expect(CommandEnvelopeSchema.safeParse(command).success).toBe(true);
    }
  });
});
