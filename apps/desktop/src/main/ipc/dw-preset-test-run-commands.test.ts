import { describe, expect, it, vi } from "vitest";
import {
  CommandEnvelopeSchema,
  createBlankDwPreset,
  createEnvelope,
  type AgentProviderRuntimeConfig,
  type CommandEnvelope,
  type CommandResult,
  type ModelUsageRecord
} from "@deepwrite/contracts";
import {
  handleDwPresetTestRunCommands,
  type DwPresetTestRunContext
} from "./dw-preset-test-run-commands";
import { ModelTestRegistry } from "./model-test-registry";

const RESULT = {
  ok: true,
  deduction: "推演",
  delivery: "交付",
  warnings: [],
  usage: {
    inputTokens: 10,
    outputTokens: 5,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens: 15
  },
  durationMs: 120,
  modelLabel: "模型"
};
const runtimeConfig: AgentProviderRuntimeConfig = {
  id: "model-1",
  label: "模型",
  provider: "custom",
  modelId: "m",
  api: "openai-responses",
  baseUrl: "https://api.example.test/v1",
  reasoning: true,
  defaultThinkingLevel: "medium",
  thinkingLevelOptions: ["low", "medium", "high"],
  temperatureOptions: [0.2, 0.7, 1.2],
  apiKey: "invalid-test-key"
};

function payload(patch: Record<string, unknown> = {}) {
  return {
    requestId: "dwtest_1",
    preset: createBlankDwPreset({ id: "cold", name: "冷面掌世者" }),
    variants: {},
    world: { task: "写一章" },
    locale: "zh-CN",
    ...patch
  };
}

function setup(options: { enabled?: boolean; result?: CommandResult } = {}) {
  const requestCommand = vi.fn(
    async (
      _worker: string,
      _command: CommandEnvelope
    ): Promise<CommandResult> =>
      options.result ?? {
        status: "accepted",
        requestId: "cmd_1",
        payload: RESULT
      }
  );
  const recordUsage = vi.fn(async (_record: ModelUsageRecord) => undefined);
  const resolveModel = vi.fn(async () => runtimeConfig);
  const registry = new ModelTestRegistry();
  const context: DwPresetTestRunContext = {
    supervisor: { requestCommand },
    ownerId: 1,
    registry,
    isEnabled: async () => options.enabled ?? true,
    resolveModel,
    recordUsage
  };
  const send = (type: string, body: unknown) =>
    handleDwPresetTestRunCommands(
      context,
      CommandEnvelopeSchema.parse(createEnvelope(type, body, { id: "cmd_1" }))
    );
  return { send, requestCommand, recordUsage, resolveModel, registry };
}

describe("DW preset test run in Main", () => {
  it.each([{}, { modelId: runtimeConfig.id }])(
    "rejects a free model resolved for %o before dispatch",
    async (patch) => {
      const { send, requestCommand, recordUsage, resolveModel } = setup();
      resolveModel.mockResolvedValue({
        ...runtimeConfig,
        managedBy: "deepwrite-free"
      });
      await expect(
        send("dwPreset.testRun", payload(patch))
      ).resolves.toMatchObject({
        status: "rejected",
        error: { message: expect.stringContaining("免费模型") }
      });
      expect(requestCommand).not.toHaveBeenCalled();
      expect(recordUsage).not.toHaveBeenCalled();
    }
  );

  it("rejects a test run while DW presets are off", async () => {
    const { send, requestCommand } = setup({ enabled: false });
    await expect(send("dwPreset.testRun", payload())).resolves.toMatchObject({
      status: "rejected",
      error: { code: "dwPreset.test_disabled" }
    });
    expect(requestCommand).not.toHaveBeenCalled();
  });

  it("validates the payload before it reaches Main", () => {
    const parse = (body: unknown) =>
      CommandEnvelopeSchema.safeParse(
        createEnvelope("dwPreset.testRun", body, { id: "cmd_1" })
      ).success;
    expect(parse(payload())).toBe(true);
    expect(parse(payload({ requestId: "" }))).toBe(false);
    expect(parse(payload({ world: {} }))).toBe(false);
    expect(parse(payload({ locale: "fr-FR" }))).toBe(false);
    expect(parse(payload({ extra: 1 }))).toBe(false);
    expect(parse(payload({ preset: { id: "x" } }))).toBe(false);
  });

  it("resolves the model in Main, sends it to the Agent and records usage as a test run", async () => {
    const { send, requestCommand, recordUsage, resolveModel } = setup();
    const result = await send(
      "dwPreset.testRun",
      payload({ modelId: "model-1", thinkingLevel: "low" })
    );
    expect(result).toMatchObject({ status: "accepted", payload: RESULT });
    expect(resolveModel).toHaveBeenCalledWith("model-1");
    const [worker, internal] = requestCommand.mock.calls[0] as unknown as [
      string,
      { type: string; payload: Record<string, unknown> }
    ];
    expect(worker).toBe("agent");
    expect(internal.type).toBe("agent.dw_preset_test_run");
    expect(internal.payload).toMatchObject({
      requestId: "dwtest_1",
      runtimeConfig: { id: "model-1" },
      thinkingLevel: "low"
    });
    expect(internal.payload).not.toHaveProperty("modelId");
    await vi.waitFor(() => expect(recordUsage).toHaveBeenCalledOnce());
    expect(recordUsage.mock.calls[0]![0]).toMatchObject({
      module: "dw-preset-test",
      actor: "subagent",
      status: "completed",
      usage: { totalTokens: 15 }
    });
  });

  it("passes no model to the Agent when none is configured", async () => {
    const { send, requestCommand, resolveModel } = setup();
    resolveModel.mockResolvedValueOnce(undefined as never);
    await send("dwPreset.testRun", payload());
    const [, internal] = requestCommand.mock.calls[0] as unknown as [
      string,
      { payload: Record<string, unknown> }
    ];
    expect(internal.payload).not.toHaveProperty("runtimeConfig");
  });

  it("cancels a run in flight and reports it as cancelled", async () => {
    const { send, requestCommand, registry } = setup();
    let release: (value: CommandResult) => void = () => undefined;
    requestCommand.mockImplementationOnce(
      (): Promise<CommandResult> =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    const running = send("dwPreset.testRun", payload());
    await vi.waitFor(() => expect(requestCommand).toHaveBeenCalledOnce());
    requestCommand.mockResolvedValueOnce({
      status: "accepted",
      requestId: "c",
      payload: { cancelled: true }
    });
    await expect(
      send("dwPreset.cancelTestRun", { requestId: "dwtest_1" })
    ).resolves.toMatchObject({
      status: "accepted",
      payload: { cancelled: true }
    });
    expect(requestCommand.mock.calls[1]![1]).toMatchObject({
      type: "agent.dw_preset_test_cancel"
    });
    release({ status: "accepted", requestId: "cmd_1", payload: RESULT });
    await expect(running).resolves.toMatchObject({
      status: "rejected",
      error: { code: "dwPreset.test_cancelled" }
    });
    expect(registry.isCancelled("dwtest_1")).toBe(false);
  });

  it("refuses a second run with the same request id", async () => {
    const { send, registry } = setup();
    registry.begin("dwtest_1", 1);
    await expect(send("dwPreset.testRun", payload())).resolves.toMatchObject({
      status: "rejected",
      error: { code: "dwPreset.test_duplicate_request" }
    });
  });
});
