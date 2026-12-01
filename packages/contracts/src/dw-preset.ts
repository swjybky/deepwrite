import { z } from "zod";

export const DW_PRESET_FORMAT = "deepwrite.dw-preset" as const;
export const DW_PRESET_SCHEMA_VERSION = 1 as const;

export const DW_PRESET_LIMITS = {
  textCharacters: 20_000,
  nameCharacters: 80,
  personaNameCharacters: 40,
  descriptionCharacters: 500,
  dialogueTurns: 20,
  groups: 12,
  variantsPerGroup: 12,
  modes: 8,
  samples: 10,
  fileBytes: 1_048_576
} as const;

export const DW_PRESET_WORLD_INPUTS = [
  "rules",
  "characters",
  "entries",
  "state",
  "previous"
] as const;
export const DwPresetWorldInputSchema = z.enum(DW_PRESET_WORLD_INPUTS);
export type DwPresetWorldInput = z.infer<typeof DwPresetWorldInputSchema>;

const limit = DW_PRESET_LIMITS;

export const DwPresetIdSchema = z
  .string()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u,
    "id 只能包含字母、数字、下划线和连字符，且不超过 64 个字符。"
  );

export const DwPresetNameSchema = z
  .string()
  .trim()
  .min(1, "名称不能为空。")
  .max(limit.nameCharacters, `名称不能超过 ${limit.nameCharacters} 个字符。`);

const textSchema = (label: string) =>
  z
    .string()
    .max(
      limit.textCharacters,
      `${label}不能超过 ${limit.textCharacters.toLocaleString("en-US")} 个字符。`
    );

export const DwPresetDialogueTurnSchema = z
  .object({
    speaker: z.enum(["user", "persona"]),
    text: z
      .string()
      .min(1, "对话内容不能为空。")
      .max(
        limit.textCharacters,
        `对话内容不能超过 ${limit.textCharacters.toLocaleString("en-US")} 个字符。`
      )
  })
  .strict();
export type DwPresetDialogueTurn = z.infer<typeof DwPresetDialogueTurnSchema>;

export const DwPresetPersonaSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "掌世者名称不能为空。")
      .max(limit.personaNameCharacters),
    prompt: textSchema("掌世者提示词"),
    dialogue: z
      .array(DwPresetDialogueTurnSchema)
      .max(limit.dialogueTurns, `对话体宣言最多 ${limit.dialogueTurns} 条。`)
      .refine(
        (turns) =>
          turns.length === 0 || turns[turns.length - 1]!.speaker === "persona",
        "对话体宣言必须以掌世者的发言结尾。"
      )
  })
  .strict();
export type DwPresetPersona = z.infer<typeof DwPresetPersonaSchema>;

export const DwPresetVariantSchema = z
  .object({
    id: DwPresetIdSchema,
    name: DwPresetNameSchema,
    content: textSchema("版本内容")
  })
  .strict();
export type DwPresetVariant = z.infer<typeof DwPresetVariantSchema>;

export const DwPresetGroupSchema = z
  .object({
    id: DwPresetIdSchema,
    name: DwPresetNameSchema,
    variants: z
      .array(DwPresetVariantSchema)
      .max(
        limit.variantsPerGroup,
        `每个部件组最多 ${limit.variantsPerGroup} 个版本。`
      )
  })
  .strict();
export type DwPresetGroup = z.infer<typeof DwPresetGroupSchema>;

export const DwPresetModeSchema = z
  .object({
    id: DwPresetIdSchema,
    name: DwPresetNameSchema,
    instruction: textSchema("搭配说明"),
    requiredInputs: z
      .array(DwPresetWorldInputSchema)
      .max(DW_PRESET_WORLD_INPUTS.length)
      .refine(
        (inputs) => new Set(inputs).size === inputs.length,
        "必填输入不能重复。"
      ),
    selection: z
      .record(DwPresetIdSchema, DwPresetIdSchema.nullable())
      .refine(
        (selection) => Object.keys(selection).length <= limit.groups,
        `搭配选择的部件组不能超过 ${limit.groups} 个。`
      )
  })
  .strict();
export type DwPresetMode = z.infer<typeof DwPresetModeSchema>;

const sampleText = z.string().max(limit.textCharacters).default("");

export const DwPresetSampleSchema = z
  .object({
    name: DwPresetNameSchema,
    rules: sampleText,
    characters: sampleText,
    entries: sampleText,
    state: sampleText,
    previous: sampleText,
    task: sampleText
  })
  .strict();
export type DwPresetSample = z.infer<typeof DwPresetSampleSchema>;

export const DwPresetSchema = z
  .object({
    format: z.literal(DW_PRESET_FORMAT),
    schemaVersion: z.literal(DW_PRESET_SCHEMA_VERSION),
    id: DwPresetIdSchema,
    name: DwPresetNameSchema,
    description: z
      .string()
      .max(
        limit.descriptionCharacters,
        `说明不能超过 ${limit.descriptionCharacters} 个字符。`
      ),
    version: z.number().int().positive(),
    persona: DwPresetPersonaSchema,
    groups: z
      .array(DwPresetGroupSchema)
      .max(limit.groups, `部件组最多 ${limit.groups} 个。`),
    modes: z
      .array(DwPresetModeSchema)
      .min(1, "至少需要一个搭配。")
      .max(limit.modes, `搭配最多 ${limit.modes} 个。`),
    samples: z
      .array(DwPresetSampleSchema)
      .max(limit.samples, `样例最多 ${limit.samples} 个。`)
      .default([])
  })
  .strict()
  .superRefine((preset, context) => {
    const duplicate = (
      ids: readonly string[],
      path: (string | number)[],
      label: string
    ) => {
      const seen = new Set<string>();
      for (const [index, id] of ids.entries()) {
        if (seen.has(id))
          context.addIssue({
            code: "custom",
            path: [...path, index, "id"],
            message: `${label} id「${id}」重复。`
          });
        seen.add(id);
      }
    };
    duplicate(
      preset.groups.map(({ id }) => id),
      ["groups"],
      "部件组"
    );
    for (const [groupIndex, group] of preset.groups.entries())
      duplicate(
        group.variants.map(({ id }) => id),
        ["groups", groupIndex, "variants"],
        "版本"
      );
    duplicate(
      preset.modes.map(({ id }) => id),
      ["modes"],
      "搭配"
    );

    const variantsByGroup = new Map(
      preset.groups.map((group) => [
        group.id,
        new Set(group.variants.map(({ id }) => id))
      ])
    );
    for (const [modeIndex, mode] of preset.modes.entries())
      for (const [groupId, variantId] of Object.entries(mode.selection)) {
        const variants = variantsByGroup.get(groupId);
        if (!variants)
          context.addIssue({
            code: "custom",
            path: ["modes", modeIndex, "selection", groupId],
            message: `搭配「${mode.name}」引用了不存在的部件组「${groupId}」。`
          });
        else if (variantId !== null && !variants.has(variantId))
          context.addIssue({
            code: "custom",
            path: ["modes", modeIndex, "selection", groupId],
            message: `搭配「${mode.name}」引用了部件组「${groupId}」里不存在的版本「${variantId}」。`
          });
      }

    if (
      new TextEncoder().encode(JSON.stringify(preset)).length > limit.fileBytes
    )
      context.addIssue({
        code: "custom",
        message: "预设文件超过 1 MB 上限。"
      });
  });
export type DwPreset = z.infer<typeof DwPresetSchema>;

export const DW_PRESET_BLANK_GROUPS = [
  { id: "world", name: "世界运转法" },
  { id: "chapter", name: "成章法" },
  { id: "style", name: "文笔" },
  { id: "emotion", name: "情感准则" },
  { id: "tone", name: "基调" },
  { id: "pov", name: "视角人称" }
] as const;

export function createBlankDwPreset(input: {
  id: string;
  name: string;
  description?: string;
  personaName?: string;
}): DwPreset {
  return DwPresetSchema.parse({
    format: DW_PRESET_FORMAT,
    schemaVersion: DW_PRESET_SCHEMA_VERSION,
    id: input.id,
    name: input.name,
    description: input.description ?? "",
    version: 1,
    persona: {
      name: input.personaName ?? "掌世者",
      prompt: "",
      dialogue: []
    },
    groups: DW_PRESET_BLANK_GROUPS.map(({ id, name }) => ({
      id,
      name,
      variants: []
    })),
    modes: [
      {
        id: "default",
        name: "默认搭配",
        instruction: "",
        requiredInputs: [],
        selection: {}
      }
    ],
    samples: []
  });
}

export const DW_PRESET_ERROR_CODES = {
  conflict: "dwPreset.conflict",
  notFound: "dwPreset.not_found",
  invalid: "dwPreset.invalid",
  failed: "dwPreset.failed"
} as const;
