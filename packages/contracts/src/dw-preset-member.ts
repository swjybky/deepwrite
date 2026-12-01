import { z } from "zod";
import { DwPresetIdSchema, DwPresetSchema } from "./dw-preset";

export const DwPresetMemberSchema = z
  .object({
    preset: DwPresetSchema,
    hash: z.string().regex(/^[0-9a-f]{64}$/u),
    defaultMode: DwPresetIdSchema,
    variantOverrides: z.record(DwPresetIdSchema, DwPresetIdSchema.nullable())
  })
  .strict()
  .superRefine((value, context) => {
    const { preset } = value;
    if (!preset.modes.some((mode) => mode.id === value.defaultMode))
      context.addIssue({
        code: "custom",
        path: ["defaultMode"],
        message: `默认搭配「${value.defaultMode}」不在预设副本里。`
      });
    for (const [groupId, variantId] of Object.entries(value.variantOverrides)) {
      const group = preset.groups.find(({ id }) => id === groupId);
      if (!group)
        context.addIssue({
          code: "custom",
          path: ["variantOverrides", groupId],
          message: `部件组「${groupId}」不在预设副本里。`
        });
      else if (
        variantId !== null &&
        !group.variants.some(({ id }) => id === variantId)
      )
        context.addIssue({
          code: "custom",
          path: ["variantOverrides", groupId],
          message: `部件组「${groupId}」里没有版本「${variantId}」。`
        });
    }
  });
export type DwPresetMember = z.infer<typeof DwPresetMemberSchema>;
