import { z } from "zod";
import {
  MORE_FEATURE_IDS,
  createDefaultMoreFeaturesSettings
} from "./renderer-primitives";
export {
  MORE_FEATURE_IDS,
  createDefaultMoreFeaturesSettings
} from "./renderer-primitives";

export const MoreFeatureIdSchema = z.enum(MORE_FEATURE_IDS);
export type MoreFeatureId = z.infer<typeof MoreFeatureIdSchema>;

const MoreFeaturePreferenceSchema = z.object({
  id: MoreFeatureIdSchema,
  visible: z.boolean()
});
export type MoreFeaturePreference = z.infer<typeof MoreFeaturePreferenceSchema>;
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
