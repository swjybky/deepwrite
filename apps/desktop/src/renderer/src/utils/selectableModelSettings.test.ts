import { describe, expect, it } from "vitest";
import type { ModelConfig, ModelSettings } from "@deepwrite/contracts";
import {
  extrasModelChoices,
  selectableModelSettings
} from "./selectableModelSettings";

function model(id: string, enabled?: boolean): ModelConfig {
  return {
    id,
    label: id,
    provider: "example",
    modelId: id,
    api: "openai-completions",
    baseUrl: "https://models.example.test/v1",
    reasoning: false,
    defaultThinkingLevel: "off",
    thinkingLevelOptions: ["low"],
    temperatureOptions: [0.1, 0.7, 1],
    hasApiKey: true,
    ...(enabled === undefined ? {} : { enabled })
  };
}

describe("selectableModelSettings", () => {
  it("hides only disabled new-site models and repairs their default", () => {
    const disabled = model("deepwrite-site-official-example", false);
    const custom = model("custom");
    const settings: ModelSettings = {
      models: [disabled, custom],
      defaultModelId: disabled.id
    };

    expect(selectableModelSettings(settings)).toEqual({
      ...settings,
      models: [custom],
      defaultModelId: custom.id
    });
  });

  it("hides JEV models from text-generation selectors and repairs default", () => {
    const jev: ModelConfig = {
      ...model("jev-scorer"),
      modelKind: "jev"
    };
    const custom = model("custom");
    const settings: ModelSettings = {
      models: [jev, custom],
      defaultModelId: jev.id
    };

    expect(selectableModelSettings(settings)).toEqual({
      ...settings,
      models: [custom],
      defaultModelId: custom.id
    });
  });

  it("preserves the original snapshot when nothing is filtered", () => {
    const settings: ModelSettings = {
      models: [model("deepwrite-site-official-example", true)],
      defaultModelId: "deepwrite-site-official-example"
    };
    expect(selectableModelSettings(settings)).toBe(settings);
  });
});

describe("non-chat More Features models", () => {
  const free: ModelConfig = {
    ...model("catalog-model"),
    managedBy: "deepwrite-free"
  };
  const custom = { ...model("custom"), modelId: "example:free" };
  const official = model("deepwrite-site-official-example");

  it("leaves a free default available for writing and requires an explicit alternative in tools", () => {
    const settings = {
      models: [free, custom, official],
      defaultModelId: free.id
    };
    expect(
      extrasModelChoices(settings.models, settings.defaultModelId)
    ).toEqual({
      available: [custom, official],
      preferred: undefined,
      defaultBlocked: true,
      hasFreeModels: true
    });
    expect(selectableModelSettings(settings)).toBe(settings);
    expect(settings.models[0]).toBe(free);
    expect(settings.defaultModelId).toBe(free.id);
  });

  it("keeps a valid default and never falls back to free, disabled or scoring models", () => {
    const excluded = [
      free,
      model("disabled", false),
      { ...model("score"), modelKind: "jev" as const }
    ];
    expect(extrasModelChoices(excluded, free.id).available).toEqual([]);
    const models = [...excluded, custom, official];
    expect(extrasModelChoices(models, official.id).preferred).toBe(official);
    expect(extrasModelChoices(models, "missing").preferred).toBe(custom);
  });
});
