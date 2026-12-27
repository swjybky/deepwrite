import { describe, expect, it } from "vitest";
import { buildModelSelectOptions } from "./modelSelectOptions";

describe("buildModelSelectOptions", () => {
  it("keeps site agents in the CNY group and restricts them to work sessions", () => {
    const model = {
      id: "deepwrite-site-official-writer",
      modelId: "writer",
      provider: "deepwrite-site",
      label: "Writer",
      executionMode: "official_agent" as const,
      cnyPerUsdMicros: 6_350_000,
      input: 0,
      output: 3.25
    };
    expect(buildModelSelectOptions([model])[0]?.disabled).toBe(true);
    expect(buildModelSelectOptions([model], true)[0]).toMatchObject({
      group: { key: "official" },
      disabled: false,
      siteAgent: true,
      prices: { cny: { input: 0, output: 3.25 } }
    });
    const [unpriced] = buildModelSelectOptions([
      { ...model, input: undefined, output: undefined }
    ]);
    expect(unpriced).toMatchObject({ siteAgent: true, disabled: true });
    expect(unpriced).not.toHaveProperty("prices");
    const [http] = buildModelSelectOptions([
      { ...model, executionMode: "http" }
    ]);
    expect(http?.prices).toEqual({
      cny: { input: 0, output: 3.25, cnyPerUsdMicros: 6_350_000 }
    });
    expect(http?.siteAgent).toBeUndefined();
    expect(http?.disabled).toBeUndefined();
  });
  it("groups official, custom providers, and free models while forwarding provider and modelId", () => {
    const options = buildModelSelectOptions([
      {
        id: "free-1",
        label: "Free Flash",
        provider: "deepwrite-free",
        modelId: "deepseek-flash",
        managedBy: "deepwrite-free"
      },
      {
        id: "custom-1",
        label: "My DeepSeek",
        provider: "deepseek",
        modelId: "deepseek-chat"
      },
      {
        id: "deepwrite-site-official-claude",
        label: "Claude Opus 5.5",
        provider: "deepwrite-site",
        modelId: "claude-opus-5-5"
      },
      {
        id: "custom-2",
        label: "Private Proxy",
        provider: "my-proxy"
      }
    ]);

    expect(options.map((option) => option.value)).toEqual([
      "deepwrite-site-official-claude",
      "custom-1",
      "custom-2",
      "free-1"
    ]);
    expect(options[0]).toMatchObject({
      provider: "deepwrite-site",
      modelId: "claude-opus-5-5",
      group: { key: "official" }
    });
    expect(options[1]).toMatchObject({
      provider: "deepseek",
      modelId: "deepseek-chat",
      group: { key: "custom:deepseek", label: "DeepSeek" }
    });
    expect(options[2]).toMatchObject({
      provider: "my-proxy",
      group: { key: "custom:my-proxy", label: "my-proxy" }
    });
    expect(options[2]).not.toHaveProperty("modelId");
    expect(options[3]).toMatchObject({
      provider: "deepwrite-free",
      modelId: "deepseek-flash",
      group: { key: "free" }
    });
  });
});
