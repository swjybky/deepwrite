import { z } from "zod";
import { EnvelopeBaseSchema } from "./envelope";
import {
  APPEARANCE_CUSTOM_FONT_DISPLAY_NAME_MAX_LENGTH,
  APPEARANCE_CUSTOM_FONT_MAX_COUNT,
  APPEARANCE_CUSTOM_FONT_MAX_FILE_BYTES,
  APPEARANCE_EDITOR_FONT_FAMILIES,
  APPEARANCE_FONT_SIZE_LIMITS,
  APPEARANCE_UI_FONT_FAMILIES,
  DEFAULT_APPEARANCE_EDITOR_FONT_FAMILY,
  DEFAULT_APPEARANCE_UI_FONT_FAMILY
} from "./renderer-primitives";
export {
  APPEARANCE_CUSTOM_FONT_DISPLAY_NAME_MAX_LENGTH,
  APPEARANCE_CUSTOM_FONT_MAX_COUNT,
  APPEARANCE_CUSTOM_FONT_MAX_FILE_BYTES,
  APPEARANCE_CUSTOM_FONT_MAX_FILES_PER_INSTALL,
  APPEARANCE_CUSTOM_FONT_MAX_TOTAL_BYTES,
  APPEARANCE_EDITOR_FONT_FAMILIES,
  APPEARANCE_EDITOR_FONT_STACKS,
  APPEARANCE_FONT_FAMILY_LABELS,
  APPEARANCE_FONT_SIZE_LIMITS,
  APPEARANCE_UI_FONT_FAMILIES,
  APPEARANCE_UI_FONT_STACKS,
  DEFAULT_APPEARANCE_CODE_FONT_SIZE,
  DEFAULT_APPEARANCE_EDITOR_FONT_FAMILY,
  DEFAULT_APPEARANCE_UI_FONT_FAMILY,
  DEFAULT_APPEARANCE_UI_FONT_SIZE,
  appearanceCustomFontCssFamily,
  appearanceCustomFontSourceUrl,
  createDefaultAppearanceSettings,
  createDefaultAppearanceTheme,
  isAppearanceCustomFontId,
  listAppearanceEditorFontFamilyOptions,
  listAppearanceUiFontFamilyOptions,
  resolveAppearanceEditorFontStack,
  resolveAppearanceUiFontStack
} from "./renderer-primitives";

export const AppearanceModeSchema = z.enum(["system", "light", "dark"]);
export type AppearanceMode = z.infer<typeof AppearanceModeSchema>;

export const AppearanceColorSchemeSchema = z.enum(["light", "dark"]);
export type AppearanceColorScheme = z.infer<typeof AppearanceColorSchemeSchema>;

export const AppearanceCustomFontIdSchema = z
  .string()
  .regex(/^font_[\da-f]{64}$/u);
export type AppearanceCustomFontId = z.infer<
  typeof AppearanceCustomFontIdSchema
>;

export const AppearanceCustomFontFormatSchema = z.enum(["ttf", "otf"]);
export type AppearanceCustomFontFormat = z.infer<
  typeof AppearanceCustomFontFormatSchema
>;

export const AppearanceCustomFontSchema = z.object({
  id: AppearanceCustomFontIdSchema,
  displayName: z
    .string()
    .trim()
    .min(1)
    .max(APPEARANCE_CUSTOM_FONT_DISPLAY_NAME_MAX_LENGTH),
  format: AppearanceCustomFontFormatSchema,
  byteSize: z
    .number()
    .int()
    .positive()
    .max(APPEARANCE_CUSTOM_FONT_MAX_FILE_BYTES),
  installedAt: z.string().datetime()
});
export type AppearanceCustomFont = z.infer<typeof AppearanceCustomFontSchema>;

export const AppearanceFontCatalogSnapshotSchema = z.object({
  fonts: z
    .array(AppearanceCustomFontSchema)
    .max(APPEARANCE_CUSTOM_FONT_MAX_COUNT)
});
export type AppearanceFontCatalogSnapshot = z.infer<
  typeof AppearanceFontCatalogSnapshotSchema
>;

export const AppearanceFontInstallFailureCodeSchema = z.enum([
  "not_regular_file",
  "unsupported_format",
  "invalid_font",
  "file_too_large",
  "catalog_limit",
  "read_failed"
]);
export type AppearanceFontInstallFailureCode = z.infer<
  typeof AppearanceFontInstallFailureCodeSchema
>;

export const AppearanceFontInstallFailureSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1)
    .max(APPEARANCE_CUSTOM_FONT_DISPLAY_NAME_MAX_LENGTH),
  code: AppearanceFontInstallFailureCodeSchema
});
export type AppearanceFontInstallFailure = z.infer<
  typeof AppearanceFontInstallFailureSchema
>;

export const AppearanceFontInstallResultSchema = z.discriminatedUnion(
  "status",
  [
    z.object({ status: z.literal("canceled") }),
    z.object({
      status: z.literal("completed"),
      catalog: AppearanceFontCatalogSnapshotSchema,
      installedIds: z.array(AppearanceCustomFontIdSchema),
      duplicateIds: z.array(AppearanceCustomFontIdSchema),
      rejected: z.array(AppearanceFontInstallFailureSchema)
    })
  ]
);
export type AppearanceFontInstallResult = z.infer<
  typeof AppearanceFontInstallResultSchema
>;

export const AppearanceUiFontFamilySchema = z.enum(APPEARANCE_UI_FONT_FAMILIES);
export type AppearanceUiFontFamily = z.infer<
  typeof AppearanceUiFontFamilySchema
>;
export const AppearanceUiFontSelectionSchema = z.union([
  AppearanceUiFontFamilySchema,
  AppearanceCustomFontIdSchema
]);
export type AppearanceUiFontSelection = z.infer<
  typeof AppearanceUiFontSelectionSchema
>;

export const AppearanceEditorFontFamilySchema = z.enum(
  APPEARANCE_EDITOR_FONT_FAMILIES
);
export type AppearanceEditorFontFamily = z.infer<
  typeof AppearanceEditorFontFamilySchema
>;
export const AppearanceEditorFontSelectionSchema = z.union([
  AppearanceEditorFontFamilySchema,
  AppearanceCustomFontIdSchema
]);
export type AppearanceEditorFontSelection = z.infer<
  typeof AppearanceEditorFontSelectionSchema
>;

export interface AppearanceFontFamilyOption<T extends string> {
  value: T;
  label: string;
  stack: string;
}

const HexColorSchema = z
  .string()
  .regex(/^#[\da-f]{6}$/iu, "颜色必须是 6 位十六进制值")
  .transform((value) => value.toUpperCase());

function fontSizeSchema(limits: { min: number; max: number }) {
  return z
    .number()
    .finite()
    .min(limits.min)
    .max(limits.max)
    .transform((value) => Math.round(value * 2) / 2);
}

export const AppearanceThemeConfigSchema = z.object({
  preset: z.string().trim().min(1),
  accent: HexColorSchema,
  background: HexColorSchema,
  foreground: HexColorSchema,
  uiFontSize: fontSizeSchema(APPEARANCE_FONT_SIZE_LIMITS.uiFontSize),
  editorFontSize: fontSizeSchema(
    APPEARANCE_FONT_SIZE_LIMITS.editorFontSize
  ).default(15),
  codeFontSize: fontSizeSchema(APPEARANCE_FONT_SIZE_LIMITS.codeFontSize),
  translucentSidebar: z.boolean()
});
export type AppearanceThemeConfig = z.infer<typeof AppearanceThemeConfigSchema>;

export const AppearanceSettingsSchema = z.object({
  startupWindowSize: z
    .object({
      width: z.number().int().positive().max(32768),
      height: z.number().int().positive().max(32768)
    })
    .nullable()
    .optional(),
  mode: AppearanceModeSchema,
  light: AppearanceThemeConfigSchema,
  dark: AppearanceThemeConfigSchema,
  uiFontFamily: AppearanceUiFontSelectionSchema.default(
    DEFAULT_APPEARANCE_UI_FONT_FAMILY
  ),
  editorFontFamily: AppearanceEditorFontSelectionSchema.default(
    DEFAULT_APPEARANCE_EDITOR_FONT_FAMILY
  )
});
export type AppearanceSettings = z.infer<typeof AppearanceSettingsSchema>;

export const AppearanceSettingsSnapshotSchema = z.object({
  persisted: z.boolean(),
  settings: AppearanceSettingsSchema
});
export type AppearanceSettingsSnapshot = z.infer<
  typeof AppearanceSettingsSnapshotSchema
>;

export const AppearanceListCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("appearance.list"),
  payload: z.object({})
});

export const AppearanceSaveCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("appearance.save"),
  payload: AppearanceSettingsSchema.extend({
    captureCurrentWindowSize: z.boolean().optional()
  })
});

export const AppearanceFontsListCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("appearance.fonts.list"),
    payload: z.object({}).strict()
  });

export const AppearanceFontsInstallCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("appearance.fonts.install"),
    payload: z.object({}).strict()
  });

export const AppearanceFontsRemoveCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("appearance.fonts.remove"),
    payload: z.object({ id: AppearanceCustomFontIdSchema }).strict()
  });

export const AppearanceFontRemoveResultSchema = z.object({
  removed: z.boolean(),
  catalog: AppearanceFontCatalogSnapshotSchema,
  appearance: AppearanceSettingsSnapshotSchema
});
export type AppearanceFontRemoveResult = z.infer<
  typeof AppearanceFontRemoveResultSchema
>;
