import { isRecord } from "@deepwrite/shared";
import { z } from "zod";
import {
  MORE_FEATURE_IDS,
  createDefaultMoreFeaturesSettings
} from "./renderer-primitives";
export {
  MORE_FEATURE_IDS,
  createDefaultMoreFeaturesSettings
} from "./renderer-primitives";

const MoreFeatureIdSchema = z.enum(MORE_FEATURE_IDS);
export type MoreFeatureId = z.infer<typeof MoreFeatureIdSchema>;

const MoreFeaturePreferenceSchema = z.object({
  id: MoreFeatureIdSchema,
  visible: z.boolean(),
  /** Pinned features sit above the "More features" row. */
  pinned: z.boolean().default(false)
});
type MoreFeaturePreference = z.infer<typeof MoreFeaturePreferenceSchema>;
export type MoreFeaturesSettings = MoreFeaturePreference[];

export const MoreFeaturesSettingsSchema = z
  .array(MoreFeaturePreferenceSchema)
  .max(MORE_FEATURE_IDS.length)
  .refine(
    (preferences) =>
      new Set(preferences.map(({ id }) => id)).size === preferences.length,
    "More feature IDs must be unique."
  )
  .transform((preferences) => {
    const configured = new Set(preferences.map(({ id }) => id));
    return [
      ...preferences,
      ...createDefaultMoreFeaturesSettings().filter(
        ({ id }) => !configured.has(id)
      )
    ];
  });

/**
 * DW presets and agent teams used to be sidebar rows of their own, with their
 * visibility in `sidebarVisibility`. Settings without an "agent-teams" feature
 * predate the merge.
 */
export function migrateSidebarSettings(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const {
    sidebarVisibility = {},
    moreFeatures = createDefaultMoreFeaturesSettings().filter(
      ({ id }) => id !== "agent-teams"
    )
  } = raw;
  if (
    !isRecord(sidebarVisibility) ||
    !Array.isArray(moreFeatures) ||
    moreFeatures.some((entry) => isRecord(entry) && entry.id === "agent-teams")
  )
    return raw;
  const { dwPresets = true, agentTeams = true, ...rest } = sidebarVisibility;
  return {
    ...raw,
    sidebarVisibility: rest,
    moreFeatures: [
      { id: "dw-preset-workbench", visible: dwPresets, pinned: true },
      { id: "agent-teams", visible: agentTeams, pinned: true },
      ...moreFeatures.filter(
        (entry) => !isRecord(entry) || entry.id !== "dw-preset-workbench"
      )
    ]
  };
}
