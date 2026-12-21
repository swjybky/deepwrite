import { z } from "zod";
import type { AgentTeamWorkspaceType } from "./agent-team-catalog";
import {
  DW_PRESET_LIMITS,
  DwPresetIdSchema,
  DwPresetSchema,
  type DwPreset,
  type DwPresetMode
} from "./dw-preset";

export const DwPresetMemberSchema = z
  .object({
    preset: DwPresetSchema,
    hash: z.string().regex(/^[0-9a-f]{64}$/u),
    defaultMode: DwPresetIdSchema,
    /** Modes the main agent may route to; absent means every mode in the copy. */
    enabledModes: z
      .array(DwPresetIdSchema)
      .min(1, "至少要启用一个搭配。")
      .max(DW_PRESET_LIMITS.modes)
      .optional(),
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
    if (value.enabledModes) {
      const seen = new Set<string>();
      for (const [index, modeId] of value.enabledModes.entries()) {
        if (seen.has(modeId))
          context.addIssue({
            code: "custom",
            path: ["enabledModes", index],
            message: `搭配「${modeId}」重复启用。`
          });
        seen.add(modeId);
        if (!preset.modes.some((mode) => mode.id === modeId))
          context.addIssue({
            code: "custom",
            path: ["enabledModes", index],
            message: `启用的搭配「${modeId}」不在预设副本里。`
          });
      }
      if (!seen.has(value.defaultMode))
        context.addIssue({
          code: "custom",
          path: ["defaultMode"],
          message: `默认搭配「${value.defaultMode}」没有启用。`
        });
    }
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

export function supportsDwPresetMembers(
  workspaceType: AgentTeamWorkspaceType
): boolean {
  return workspaceType !== "academic";
}

/** The member's routable modes, in the preset's own order. */
export function dwPresetMemberModes(
  member: Pick<DwPresetMember, "enabledModes"> & {
    preset: Pick<DwPreset, "modes">;
  }
): DwPresetMode[] {
  const enabled = member.enabledModes;
  if (!enabled) return [...member.preset.modes];
  return member.preset.modes.filter((mode) => enabled.includes(mode.id));
}
