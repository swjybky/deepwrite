import { z } from "zod";
import {
  AgentProviderRuntimeConfigSchema,
  ThinkingLevelSchema
} from "./model-configuration";
import { AgentUsageSchema } from "./agent-usage";
import { DwPresetIdSchema, DwPresetSchema } from "./dw-preset";
import { DwPresetWorldPackSchema } from "./dw-preset-compile";
import { EnvelopeBaseSchema } from "./envelope";

export const DW_PRESET_TEST_RAW_MAX_CHARACTERS = 20_000;

const RequestIdSchema = z.string().trim().min(1).max(120);

export const DwPresetTestRunInputSchema = z
  .object({
    requestId: RequestIdSchema,
    preset: DwPresetSchema,
    mode: DwPresetIdSchema.optional(),
    variants: z.record(DwPresetIdSchema, DwPresetIdSchema.nullable()),
    world: DwPresetWorldPackSchema,
    modelId: z.string().trim().min(1).max(240).optional(),
    thinkingLevel: ThinkingLevelSchema.optional(),
    locale: z.enum(["zh-CN", "en-US"])
  })
  .strict();
export type DwPresetTestRunInput = z.infer<typeof DwPresetTestRunInputSchema>;

export const DwPresetTestRunCancelInputSchema = z
  .object({ requestId: RequestIdSchema })
  .strict();
export type DwPresetTestRunCancelInput = z.infer<
  typeof DwPresetTestRunCancelInputSchema
>;

export const DwPresetTestRunResultSchema = z
  .object({
    ok: z.boolean(),
    deduction: z.string().optional(),
    delivery: z.string().optional(),
    warnings: z.array(z.string().max(500)).max(20),
    raw: z.string().max(DW_PRESET_TEST_RAW_MAX_CHARACTERS).optional(),
    error: z
      .object({ message: z.string().max(4_000) })
      .strict()
      .optional(),
    usage: AgentUsageSchema.optional(),
    durationMs: z.number().int().nonnegative(),
    modelLabel: z.string().max(240).optional()
  })
  .strict();
export type DwPresetTestRunResult = z.infer<typeof DwPresetTestRunResultSchema>;

export const DwPresetTestRunCancelResultSchema = z
  .object({ cancelled: z.boolean() })
  .strict();

export const AgentDwPresetTestRunPayloadSchema =
  DwPresetTestRunInputSchema.omit({ modelId: true }).extend({
    runtimeConfig: AgentProviderRuntimeConfigSchema.optional()
  });
export type AgentDwPresetTestRunPayload = z.infer<
  typeof AgentDwPresetTestRunPayloadSchema
>;

const envelope = <T extends string, S extends z.ZodType>(type: T, payload: S) =>
  EnvelopeBaseSchema.extend({ type: z.literal(type), payload });

export const DwPresetTestRunPublicCommandSchemas = [
  envelope("dwPreset.testRun", DwPresetTestRunInputSchema),
  envelope("dwPreset.cancelTestRun", DwPresetTestRunCancelInputSchema)
] as const;

export const DW_PRESET_TEST_RUN_INTERNAL_COMMAND_TYPES = [
  "agent.dw_preset_test_run",
  "agent.dw_preset_test_cancel"
] as const;

export const DwPresetTestRunCommandSchemas = [
  ...DwPresetTestRunPublicCommandSchemas,
  envelope("agent.dw_preset_test_run", AgentDwPresetTestRunPayloadSchema),
  envelope("agent.dw_preset_test_cancel", DwPresetTestRunCancelInputSchema)
] as const;

export const DW_PRESET_TEST_ERROR_CODES = {
  disabled: "dwPreset.test_disabled",
  cancelled: "dwPreset.test_cancelled",
  duplicate: "dwPreset.test_duplicate_request"
} as const;
