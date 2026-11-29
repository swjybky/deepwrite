import type { AgentProviderRuntimeConfig } from "@deepwrite/contracts";
import type { Context, Tool } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { buildProviderRuntime } from "./provider-runtime";

const config: AgentProviderRuntimeConfig = {
  id: "responses-compat",
  label: "Responses test model",
  provider: "openai",
  modelId: "gpt-6.2-sol",
  api: "openai-responses",
  baseUrl: "https://responses.example.test/v1",
  apiKey: "invalid-test-key",
  reasoning: true,
  defaultThinkingLevel: "max",
  thinkingLevelOptions: ["low", "high", "max"],
  temperatureOptions: [0.1, 0.7, 1]
};

const tool: Tool = {
  name: "lookup",
  description: "Look up an item by id.",
  parameters: Type.Object({
    id: Type.String(),
    note: Type.Optional(Type.String())
  })
};
const userMessage = {
  role: "user",
  content: "Look it up.",
  timestamp: 1
} as const;

async function capture(
  modelConfig: AgentProviderRuntimeConfig,
  context: Context
): Promise<Record<string, unknown>> {
  const { model, streamFn } = buildProviderRuntime(
    modelConfig,
    undefined,
    "max"
  );
  let payload: Record<string, unknown> | undefined;
  await (
    await streamFn(model, context, {
      reasoning: "xhigh",
      onPayload(value) {
        payload = value as Record<string, unknown>;
        throw new Error("Captured Responses payload before transport");
      }
    })
  ).result();
  expect(payload).toBeDefined();
  return payload!;
}

describe("Responses payload compatibility", () => {
  it("keeps initial GPT-6.2 tools and selected effort at the top level", async () => {
    const payload = await capture(config, {
      messages: [userMessage],
      tools: [tool]
    });
    expect(payload).toMatchObject({
      tools: [
        { name: "lookup", strict: false, parameters: { required: ["id"] } }
      ],
      reasoning: { effort: "max" }
    });
    expect(payload.input).not.toContainEqual(
      expect.objectContaining({ type: "additional_tools" })
    );
    expect(payload.input).not.toContainEqual(
      expect.objectContaining({ type: "configuration_update" })
    );
  });

  it("keeps native tool changes available when the transcript has later declarations", async () => {
    const payload = await capture(config, {
      tools: [tool],
      messages: [
        userMessage,
        {
          role: "system",
          content: "A new tool is available.",
          timestamp: 2,
          toolsAdded: [{ ...tool, name: "later_lookup" }]
        }
      ]
    });
    expect(payload.input).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "additional_tools",
          tools: [expect.objectContaining({ name: "lookup" })]
        }),
        expect.objectContaining({
          type: "additional_tools",
          tools: [expect.objectContaining({ name: "later_lookup" })]
        })
      ])
    );
    expect(payload.reasoning).toMatchObject({ effort: "max" });
  });

  it("does not send the strict flag to unknown custom Responses gateways by default", async () => {
    const payload = await capture(
      { ...config, provider: "custom", modelId: "private-gateway-model" },
      { messages: [userMessage], tools: [tool] }
    );
    expect(payload.tools).toMatchObject([{ name: "lookup" }]);
    expect(payload.tools).not.toContainEqual(
      expect.objectContaining({ strict: expect.anything() })
    );
  });
});
