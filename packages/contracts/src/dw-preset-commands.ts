import { z } from "zod";
import { EnvelopeBaseSchema } from "./envelope";
import type {
  DwPresetTestRunCancelInput,
  DwPresetTestRunInput,
  DwPresetTestRunResult
} from "./dw-preset-test-run";
import {
  DW_PRESET_LIMITS,
  DwPresetIdSchema,
  DwPresetNameSchema,
  DwPresetSchema,
  type DwPreset
} from "./dw-preset";

const limit = DW_PRESET_LIMITS;

export const DwPresetSummarySchema = z
  .object({
    id: DwPresetIdSchema,
    name: DwPresetNameSchema,
    description: z.string().max(limit.descriptionCharacters),
    version: z.number().int().positive(),
    personaName: z.string().min(1).max(limit.personaNameCharacters),
    groupCount: z.number().int().nonnegative(),
    variantCount: z.number().int().nonnegative(),
    modeCount: z.number().int().nonnegative(),
    updatedAt: z.string().datetime()
  })
  .strict();
export type DwPresetSummary = z.infer<typeof DwPresetSummarySchema>;

export const DwPresetInvalidFileSchema = z
  .object({
    fileName: z.string().min(1).max(300),
    reason: z.string().max(1000)
  })
  .strict();
export type DwPresetInvalidFile = z.infer<typeof DwPresetInvalidFileSchema>;

export const DwPresetListResultSchema = z
  .object({
    presets: z.array(DwPresetSummarySchema),
    invalid: z.array(DwPresetInvalidFileSchema).max(100)
  })
  .strict();
export type DwPresetListResult = z.infer<typeof DwPresetListResultSchema>;

export const DwPresetIdInputSchema = z
  .object({ id: DwPresetIdSchema })
  .strict();
export type DwPresetIdInput = z.infer<typeof DwPresetIdInputSchema>;

export const DwPresetSaveInputSchema = z
  .object({ preset: DwPresetSchema })
  .strict();
export type DwPresetSaveInput = z.infer<typeof DwPresetSaveInputSchema>;

export const DwPresetCreateInputSchema = z
  .object({ name: DwPresetNameSchema })
  .strict();
export type DwPresetCreateInput = z.infer<typeof DwPresetCreateInputSchema>;

export const DwPresetDeleteResultSchema = z
  .object({ id: DwPresetIdSchema })
  .strict();
export type DwPresetDeleteResult = z.infer<typeof DwPresetDeleteResultSchema>;

export const DwPresetImportedSchema = z
  .object({
    preset: DwPresetSummarySchema,
    renamed: z.boolean()
  })
  .strict();
export type DwPresetImported = z.infer<typeof DwPresetImportedSchema>;

export const DwPresetTrashFileNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.\d{10,}\.json$/u);

export const DwPresetTrashItemSchema = z
  .object({
    fileName: DwPresetTrashFileNameSchema,
    id: DwPresetIdSchema,
    name: DwPresetNameSchema,
    deletedAt: z.string().datetime()
  })
  .strict();
export type DwPresetTrashItem = z.infer<typeof DwPresetTrashItemSchema>;

export const DwPresetTrashResultSchema = z
  .object({ items: z.array(DwPresetTrashItemSchema) })
  .strict();
export type DwPresetTrashResult = z.infer<typeof DwPresetTrashResultSchema>;

export const DwPresetRestoreInputSchema = z
  .object({ fileName: DwPresetTrashFileNameSchema })
  .strict();
export type DwPresetRestoreInput = z.infer<typeof DwPresetRestoreInputSchema>;

export const DwPresetImportResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("cancelled") }).strict(),
  DwPresetImportedSchema.extend({ status: z.literal("imported") }).strict()
]);
export type DwPresetImportResult = z.infer<typeof DwPresetImportResultSchema>;

export const DwPresetExportResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("cancelled") }).strict(),
  z
    .object({
      status: z.literal("saved"),
      filePath: z.string().min(1).max(4096)
    })
    .strict()
]);
export type DwPresetExportResult = z.infer<typeof DwPresetExportResultSchema>;

export const DwPresetCoreInputSchema = z
  .object({
    directory: z.string().min(1).max(4096),
    operation: z.discriminatedUnion("type", [
      z.object({ type: z.literal("list") }).strict(),
      z.object({ type: z.literal("get"), id: DwPresetIdSchema }).strict(),
      z.object({ type: z.literal("save"), preset: DwPresetSchema }).strict(),
      z
        .object({ type: z.literal("create"), name: DwPresetNameSchema })
        .strict(),
      z.object({ type: z.literal("duplicate"), id: DwPresetIdSchema }).strict(),
      z
        .object({ type: z.literal("importPreset"), preset: DwPresetSchema })
        .strict(),
      z.object({ type: z.literal("delete"), id: DwPresetIdSchema }).strict(),
      z.object({ type: z.literal("listTrash") }).strict(),
      z
        .object({
          type: z.literal("restore"),
          fileName: DwPresetTrashFileNameSchema
        })
        .strict(),
      z
        .object({
          type: z.literal("import"),
          data: z
            .string()
            .max(Math.ceil(limit.fileBytes / 3) * 4)
            .regex(/^[A-Za-z0-9+/]*={0,2}$/u)
        })
        .strict()
    ])
  })
  .strict();
export type DwPresetCoreInput = z.infer<typeof DwPresetCoreInputSchema>;

const envelope = <T extends string, S extends z.ZodType>(type: T, payload: S) =>
  EnvelopeBaseSchema.extend({ type: z.literal(type), payload });

const EmptyPayloadSchema = z.object({}).strict();

export const DwPresetPublicCommandSchemas = [
  envelope("dwPreset.list", EmptyPayloadSchema),
  envelope("dwPreset.get", DwPresetIdInputSchema),
  envelope("dwPreset.save", DwPresetSaveInputSchema),
  envelope("dwPreset.create", DwPresetCreateInputSchema),
  envelope("dwPreset.duplicate", DwPresetIdInputSchema),
  envelope("dwPreset.delete", DwPresetIdInputSchema),
  envelope("dwPreset.listTrash", EmptyPayloadSchema),
  envelope("dwPreset.restore", DwPresetRestoreInputSchema),
  envelope("dwPreset.import", EmptyPayloadSchema),
  envelope("dwPreset.importPreset", DwPresetSaveInputSchema),
  envelope("dwPreset.export", DwPresetIdInputSchema)
] as const;

/** Main → Core only; Main rejects this from the Renderer. */
export const DW_PRESET_INTERNAL_COMMAND_TYPES = ["dwPreset.core"] as const;

export const DwPresetCommandSchemas = [
  ...DwPresetPublicCommandSchemas,
  envelope("dwPreset.core", DwPresetCoreInputSchema)
] as const;

export interface DwPresetApi {
  list(): Promise<DwPresetListResult>;
  get(input: DwPresetIdInput): Promise<DwPreset>;
  save(input: DwPresetSaveInput): Promise<DwPreset>;
  create(input: DwPresetCreateInput): Promise<DwPreset>;
  duplicate(input: DwPresetIdInput): Promise<DwPreset>;
  delete(input: DwPresetIdInput): Promise<DwPresetDeleteResult>;
  listTrash(): Promise<DwPresetTrashResult>;
  restore(input: DwPresetRestoreInput): Promise<DwPresetImported>;
  import(): Promise<DwPresetImportResult>;
  /** Saves a preset object like an import: a taken id or name gets a new id and 名称（2）. */
  importPreset(input: DwPresetSaveInput): Promise<DwPresetImported>;
  export(input: DwPresetIdInput): Promise<DwPresetExportResult>;
  testRun(input: DwPresetTestRunInput): Promise<DwPresetTestRunResult>;
  cancelTestRun(
    input: DwPresetTestRunCancelInput
  ): Promise<{ cancelled: boolean }>;
}
