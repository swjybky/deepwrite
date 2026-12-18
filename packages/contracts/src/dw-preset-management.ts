import { z } from "zod";
import { EnvelopeBaseSchema } from "./envelope";
import { LibraryManagementScopeSchema } from "./library-management-scope";
import {
  DW_PRESET_LIMITS,
  DW_PRESET_WORLD_INPUTS,
  DwPresetDialogueTurnSchema,
  DwPresetIdSchema,
  DwPresetNameSchema,
  DwPresetSampleSchema,
  DwPresetSchema,
  DwPresetWorldInputSchema
} from "./dw-preset";

export const PRESET_MANAGEMENT_INVOCATION_POLICY =
  "仅在用户主动要求查看或局部修改现有 DW 预设的掌世者、部件、搭配或样例时调用预设管理工具。普通写作或仅在对话中提及预设名称不触发，历史中已完成的请求不构成本次授权。先列出并读取目标预设，再提交局部修改。目标不明确时询问用户。不得新建、复制、删除、导出、导入预设，也不得修改作品或团队绑定。每次修改在审阅卡上逐项展示差异，用户明确接受后才保存。自动审批设置不能跳过预设审阅。";

export const PresetManagementRuntimeContextSchema = z
  .object({
    scope: LibraryManagementScopeSchema,
    description: z.string().trim().min(1).max(1_000)
  })
  .strict();
export type PresetManagementRuntimeContext = z.infer<
  typeof PresetManagementRuntimeContextSchema
>;

export const DW_PRESET_CHANGE_MAX_OPERATIONS = 20;

const PresetTextSchema = z.string().max(DW_PRESET_LIMITS.textCharacters);
const PresetSelectionSchema = z.record(
  DwPresetIdSchema,
  DwPresetIdSchema.nullable()
);
const PresetRequiredInputsSchema = z
  .array(DwPresetWorldInputSchema)
  .max(DW_PRESET_WORLD_INPUTS.length);

export const DwPresetTextReplacementSchema = z
  .object({
    originalText: z.string().min(1).max(2_400),
    newText: PresetTextSchema
  })
  .strict();
export type DwPresetTextReplacement = z.infer<
  typeof DwPresetTextReplacementSchema
>;

const UpdateInfoOperationSchema = z.strictObject({
  action: z.literal("update-info"),
  name: DwPresetNameSchema.optional(),
  description: z.string().max(DW_PRESET_LIMITS.descriptionCharacters).optional()
});

const UpdatePersonaOperationSchema = z.strictObject({
  action: z.literal("update-persona"),
  name: z
    .string()
    .trim()
    .min(1)
    .max(DW_PRESET_LIMITS.personaNameCharacters)
    .optional(),
  /** Full replacement for persona prompt; mutually exclusive with promptReplacements. */
  prompt: PresetTextSchema.optional(),
  promptReplacements: z
    .array(DwPresetTextReplacementSchema)
    .min(1)
    .max(DW_PRESET_CHANGE_MAX_OPERATIONS)
    .optional(),
  dialogue: z
    .array(DwPresetDialogueTurnSchema)
    .max(DW_PRESET_LIMITS.dialogueTurns)
    .optional()
});

const AddGroupOperationSchema = z.strictObject({
  action: z.literal("add-group"),
  id: DwPresetIdSchema.optional(),
  name: DwPresetNameSchema
});

const UpdateGroupOperationSchema = z.strictObject({
  action: z.literal("update-group"),
  groupId: DwPresetIdSchema,
  name: DwPresetNameSchema.optional(),
  move: z.enum(["up", "down"]).optional()
});

const RemoveGroupOperationSchema = z.strictObject({
  action: z.literal("remove-group"),
  groupId: DwPresetIdSchema
});

const AddVariantOperationSchema = z.strictObject({
  action: z.literal("add-variant"),
  groupId: DwPresetIdSchema,
  id: DwPresetIdSchema.optional(),
  name: DwPresetNameSchema,
  content: PresetTextSchema.optional()
});

const UpdateVariantOperationSchema = z.strictObject({
  action: z.literal("update-variant"),
  groupId: DwPresetIdSchema,
  variantId: DwPresetIdSchema,
  name: DwPresetNameSchema.optional(),
  /** Full replacement for variant content; mutually exclusive with contentReplacements. */
  content: PresetTextSchema.optional(),
  contentReplacements: z
    .array(DwPresetTextReplacementSchema)
    .min(1)
    .max(DW_PRESET_CHANGE_MAX_OPERATIONS)
    .optional()
});

const RemoveVariantOperationSchema = z.strictObject({
  action: z.literal("remove-variant"),
  groupId: DwPresetIdSchema,
  variantId: DwPresetIdSchema
});

const AddModeOperationSchema = z.strictObject({
  action: z.literal("add-mode"),
  id: DwPresetIdSchema.optional(),
  name: DwPresetNameSchema,
  instruction: PresetTextSchema.optional(),
  requiredInputs: PresetRequiredInputsSchema.optional(),
  selection: PresetSelectionSchema.optional()
});

const UpdateModeOperationSchema = z.strictObject({
  action: z.literal("update-mode"),
  modeId: DwPresetIdSchema,
  name: DwPresetNameSchema.optional(),
  /** Full replacement for mode instruction; mutually exclusive with instructionReplacements. */
  instruction: PresetTextSchema.optional(),
  instructionReplacements: z
    .array(DwPresetTextReplacementSchema)
    .min(1)
    .max(DW_PRESET_CHANGE_MAX_OPERATIONS)
    .optional(),
  requiredInputs: PresetRequiredInputsSchema.optional(),
  selectionPatch: PresetSelectionSchema.optional()
});

const RemoveModeOperationSchema = z.strictObject({
  action: z.literal("remove-mode"),
  modeId: DwPresetIdSchema
});

const UpsertSampleOperationSchema = z.strictObject({
  action: z.literal("upsert-sample"),
  sample: DwPresetSampleSchema
});

const RemoveSampleOperationSchema = z.strictObject({
  action: z.literal("remove-sample"),
  name: DwPresetNameSchema
});

/** Kept refine-free so JSON Schema export remains portable across model providers. */
export const DwPresetPatchOperationSchema = z.discriminatedUnion("action", [
  UpdateInfoOperationSchema,
  UpdatePersonaOperationSchema,
  AddGroupOperationSchema,
  UpdateGroupOperationSchema,
  RemoveGroupOperationSchema,
  AddVariantOperationSchema,
  UpdateVariantOperationSchema,
  RemoveVariantOperationSchema,
  AddModeOperationSchema,
  UpdateModeOperationSchema,
  RemoveModeOperationSchema,
  UpsertSampleOperationSchema,
  RemoveSampleOperationSchema
]);
export type DwPresetPatchOperation = z.infer<
  typeof DwPresetPatchOperationSchema
>;

export function dwPresetPatchOperationJsonSchema() {
  return z.toJSONSchema(DwPresetPatchOperationSchema, {
    target: "draft-7",
    io: "input"
  });
}

export const DwPresetChangePreviewInputSchema = z
  .object({
    scope: LibraryManagementScopeSchema,
    presetId: DwPresetIdSchema,
    baseVersion: z.number().int().positive(),
    summary: z.string().trim().min(1).max(1_000),
    operations: z
      .array(DwPresetPatchOperationSchema)
      .min(1)
      .max(DW_PRESET_CHANGE_MAX_OPERATIONS)
  })
  .strict();
export type DwPresetChangePreviewInput = z.infer<
  typeof DwPresetChangePreviewInputSchema
>;

/** The exact preset snapshot transition shown for user review and re-checked on save. */
export const DwPresetChangeSchema = z
  .object({
    scope: LibraryManagementScopeSchema,
    presetId: DwPresetIdSchema,
    baseVersion: z.number().int().positive(),
    summary: z.string().trim().min(1).max(1_000),
    before: DwPresetSchema,
    after: DwPresetSchema
  })
  .strict();
export type DwPresetChange = z.infer<typeof DwPresetChangeSchema>;

export const DwPresetChangeReviewSchema = DwPresetChangeSchema;
export type DwPresetChangeReview = z.infer<typeof DwPresetChangeReviewSchema>;

export const DwPresetChangeAppliedResultSchema = z
  .object({
    presetId: DwPresetIdSchema,
    name: DwPresetNameSchema,
    version: z.number().int().positive()
  })
  .strict();
export type DwPresetChangeAppliedResult = z.infer<
  typeof DwPresetChangeAppliedResultSchema
>;

/** Internal Agent-to-Main commands, intercepted before reaching Core. */
export const PresetManagementCommandSchemas = [
  EnvelopeBaseSchema.extend({
    type: z.literal("dwPreset.agentList"),
    payload: z.object({ scope: LibraryManagementScopeSchema }).strict()
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("dwPreset.agentRead"),
    payload: z
      .object({
        scope: LibraryManagementScopeSchema,
        presetId: DwPresetIdSchema
      })
      .strict()
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("dwPreset.agentPreviewChange"),
    payload: DwPresetChangePreviewInputSchema
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("dwPreset.agentApplyChange"),
    payload: DwPresetChangeSchema.extend({
      reviewRequestId: z.string().min(1).max(512)
    }).strict()
  })
] as const;
