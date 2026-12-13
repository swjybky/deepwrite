import {
  AgentDwPresetTestRunPayloadSchema,
  CommandEnvelopeSchema,
  DW_PRESET_ERROR_CODES,
  DW_PRESET_TEST_ERROR_CODES,
  DwPresetTestRunCancelResultSchema,
  DwPresetTestRunResultSchema,
  assertNonChatExtrasModelAllowed,
  createEnvelope,
  type AgentProviderRuntimeConfig,
  type CommandEnvelope,
  type CommandResult,
  type ModelUsageRecord
} from "@deepwrite/contracts";
import { createId } from "@deepwrite/shared";
import type { UtilitySupervisor } from "../supervisor";
import { createUsageModelSnapshot } from "../usage-observation";
import { rejectedResult, safeErrorDetails } from "./errors";
import type { ModelTestRegistry } from "./model-test-registry";

export interface DwPresetTestRunContext {
  supervisor: Pick<UtilitySupervisor, "requestCommand">;
  ownerId: number;
  registry: ModelTestRegistry;
  isEnabled(): Promise<boolean>;
  resolveModel(
    modelId: string | undefined
  ): Promise<AgentProviderRuntimeConfig | undefined>;
  recordUsage(record: ModelUsageRecord): Promise<void>;
}

const TEST_RUN_TIMEOUT_MS = 10 * 60_000;

export async function cancelDwPresetTestInAgent(
  supervisor: Pick<UtilitySupervisor, "requestCommand">,
  requestId: string
): Promise<boolean> {
  const result = await supervisor.requestCommand(
    "agent",
    CommandEnvelopeSchema.parse(
      createEnvelope(
        "agent.dw_preset_test_cancel",
        { requestId },
        { id: createId("cmd_dw_preset_test_cancel") }
      )
    ),
    5_000
  );
  return result.status === "accepted"
    ? DwPresetTestRunCancelResultSchema.parse(result.payload).cancelled
    : false;
}

async function testRun(
  ctx: DwPresetTestRunContext,
  command: Extract<CommandEnvelope, { type: "dwPreset.testRun" }>
): Promise<CommandResult> {
  if (!(await ctx.isEnabled()))
    return rejectedResult(
      command.id,
      DW_PRESET_TEST_ERROR_CODES.disabled,
      "请先在设置里启用 DW 预设。"
    );
  const { requestId, modelId, ...rest } = command.payload;
  const cancelled = () =>
    rejectedResult(
      command.id,
      DW_PRESET_TEST_ERROR_CODES.cancelled,
      "试运行已取消。"
    );
  if (!ctx.registry.begin(requestId, ctx.ownerId))
    return rejectedResult(
      command.id,
      DW_PRESET_TEST_ERROR_CODES.duplicate,
      "该试运行请求已在进行中。"
    );
  try {
    const runtimeConfig = await ctx.resolveModel(modelId);
    if (ctx.registry.isCancelled(requestId)) return cancelled();
    if (runtimeConfig) assertNonChatExtrasModelAllowed(runtimeConfig);
    const internal = CommandEnvelopeSchema.parse(
      createEnvelope(
        "agent.dw_preset_test_run",
        AgentDwPresetTestRunPayloadSchema.parse({
          requestId,
          ...rest,
          ...(runtimeConfig ? { runtimeConfig } : {})
        }),
        { id: command.id, context: command.context }
      )
    );
    ctx.registry.markDispatched(requestId);
    const result = await ctx.supervisor.requestCommand(
      "agent",
      internal,
      TEST_RUN_TIMEOUT_MS
    );
    if (ctx.registry.isCancelled(requestId)) return cancelled();
    if (result.status !== "accepted") return result;
    const payload = DwPresetTestRunResultSchema.parse(result.payload);
    if (payload.usage && runtimeConfig)
      void ctx
        .recordUsage({
          id: `v2:dw-preset-test:${command.id}`,
          occurredAt: new Date().toISOString(),
          model: createUsageModelSnapshot(
            {
              provider: runtimeConfig.provider,
              model: runtimeConfig.modelId,
              mode: "provider",
              configId: runtimeConfig.id
            },
            runtimeConfig
          ),
          module: "dw-preset-test",
          actor: "subagent",
          status: payload.ok ? "completed" : "error",
          usage: payload.usage
        })
        .catch(() => undefined);
    return { status: "accepted", requestId: command.id, payload };
  } catch (error: unknown) {
    if (ctx.registry.isCancelled(requestId)) return cancelled();
    return rejectedResult(
      command.id,
      DW_PRESET_ERROR_CODES.failed,
      error instanceof Error ? error.message : "试运行失败。",
      safeErrorDetails(error)
    );
  } finally {
    ctx.registry.finish(requestId);
  }
}

/** Renderer → Main for the workbench trial run; the model key never leaves Main. */
export async function handleDwPresetTestRunCommands(
  ctx: DwPresetTestRunContext,
  command: CommandEnvelope
): Promise<CommandResult | undefined> {
  if (command.type === "dwPreset.testRun") return testRun(ctx, command);
  if (command.type !== "dwPreset.cancelTestRun") return undefined;
  const { requestId } = command.payload;
  const cancelled = await ctx.registry.cancel(requestId, ctx.ownerId, (id) =>
    cancelDwPresetTestInAgent(ctx.supervisor, id)
  );
  return {
    status: "accepted",
    requestId: command.id,
    payload: DwPresetTestRunCancelResultSchema.parse({ cancelled })
  };
}
