import {
  DEFAULT_CUSTOM_MODEL_CONTEXT_WINDOW,
  type AgentProviderRuntimeConfig
} from "@deepwrite/contracts";
import { describe, expect, it } from "vitest";
import { buildProviderRuntime } from "./provider-runtime";

describe("PI thinking level compatibility", () => {
  it.each([
    ["minimax-codeplan", "https://api.minimaxi.com/v1"],
    ["custom", "https://api.minimax.io/v1"]
  ])(
    "uses M4 capacity and native chat roles for %s",
    async (provider, baseUrl) => {
      const config: AgentProviderRuntimeConfig = {
        id: "m4-writer",
        label: "My writer",
        provider,
        baseUrl,
        modelId: "MiniMax-M4",
        api: "openai-completions",
        reasoning: true,
        defaultThinkingLevel: "high",
        thinkingLevelOptions: ["low", "medium", "high", "xhigh", "max"],
        temperatureOptions: [0.2, 0.6, 1.2],
        apiKey: "test-only"
      };
      const { model, streamFn } = buildProviderRuntime(
        config,
        undefined,
        "max"
      );
      let payload: unknown;
      const stream = await streamFn(
        model,
        {
          systemPrompt: "Edit the passage.",
          messages: [{ role: "user", content: "First draft.", timestamp: 1 }]
        },
        {
          reasoning: "xhigh",
          onPayload: (value) => {
            payload = value;
            throw new Error("Captured request before transport");
          }
        }
      );
      await stream.result();
      expect(payload).toMatchObject({
        model: "MiniMax-M4",
        messages: [{ role: "system" }, { role: "user" }],
        reasoning_effort: "max"
      });
      expect(model).toMatchObject({
        baseUrl,
        contextWindow: 1_000_000,
        maxTokens: 262_144,
        input: ["text", "image"],
        thinkingLevelMap: { off: null, minimal: "low", low: "low" }
      });
      expect(
        buildProviderRuntime({
          ...config,
          contextWindow: 40_000,
          maxTokens: 2_048
        }).model
      ).toMatchObject({ contextWindow: 40_000, maxTokens: 2_048 });
      const proxy = buildProviderRuntime({
        ...config,
        baseUrl: "https://gateway.example.test/v1"
      }).model;
      expect(proxy.contextWindow).toBe(DEFAULT_CUSTOM_MODEL_CONTEXT_WINDOW);
    }
  );

  it("preserves built-in thinking maps while carrying max and custom levels", () => {
    const builtinConfig: AgentProviderRuntimeConfig = {
      id: "deepseek-v4-pro",
      label: "DeepSeek V4 Pro",
      provider: "deepseek",
      modelId: "deepseek-v4-pro",
      api: "openai-completions",
      baseUrl: "",
      reasoning: false,
      defaultThinkingLevel: "off",
      thinkingLevelOptions: [
        "minimal",
        "low",
        "medium",
        "high",
        "xhigh",
        "max"
      ],
      temperatureOptions: [0.2, 0.6, 1.2],
      apiKey: ""
    };

    expect(
      buildProviderRuntime(builtinConfig, undefined, "low").model
        .thinkingLevelMap
    ).toMatchObject({ high: "high", max: "max" });
    expect(
      buildProviderRuntime(builtinConfig, undefined, "xhigh").model
        .thinkingLevelMap
    ).toMatchObject({ high: "high", max: "max" });
    expect(
      buildProviderRuntime(builtinConfig, undefined, "max").model
        .thinkingLevelMap
    ).toMatchObject({ high: "high", max: "max", xhigh: "max" });

    const customConfig: AgentProviderRuntimeConfig = {
      ...builtinConfig,
      provider: "custom",
      modelId: "custom-writer",
      baseUrl: "https://ollama.example.test/v1",
      thinkingLevelOptions: [
        "minimal",
        "low",
        "medium",
        "high",
        "xhigh",
        "max",
        "ultra"
      ]
    };
    expect(
      buildProviderRuntime(customConfig, undefined, "xhigh").model
        .thinkingLevelMap
    ).toMatchObject({ xhigh: "xhigh" });
    expect(
      buildProviderRuntime(customConfig, undefined, "ultra").model
        .thinkingLevelMap
    ).toMatchObject({ xhigh: "ultra" });
  });
});
