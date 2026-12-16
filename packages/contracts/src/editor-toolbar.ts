import { z } from "zod";
import {
  EDITOR_TOOLBAR_AI_PROMPT_CONTENT_MAX_LENGTH,
  EDITOR_TOOLBAR_AI_PROMPT_MAX_ITEMS,
  EDITOR_TOOLBAR_AI_PROMPT_NAME_MAX_LENGTH,
  EDITOR_TOOLBAR_BUTTON_IDS,
  createDefaultEditorToolbarVisibility,
  normalizeEditorToolbarVisibility
} from "./renderer-primitives";
export {
  EDITOR_TOOLBAR_AI_PROMPT_CONTENT_MAX_LENGTH,
  EDITOR_TOOLBAR_AI_PROMPT_MAX_ITEMS,
  EDITOR_TOOLBAR_AI_PROMPT_NAME_MAX_LENGTH,
  EDITOR_TOOLBAR_BUTTON_IDS,
  createDefaultEditorToolbarSettings,
  createDefaultEditorToolbarVisibility,
  isEditorToolbarButtonHideLocked,
  normalizeEditorToolbarVisibility,
  resolveEffectiveTextViewMode
} from "./renderer-primitives";

const _EditorToolbarButtonIdSchema = z.enum(EDITOR_TOOLBAR_BUTTON_IDS);
export type EditorToolbarButtonId = z.infer<
  typeof _EditorToolbarButtonIdSchema
>;

const RawEditorToolbarVisibilitySchema = z.object({
  edit: z.boolean().default(true),
  preview: z.boolean().default(true),
  undo: z.boolean().default(true),
  redo: z.boolean().default(true),
  find: z.boolean().default(true),
  replace: z.boolean().default(true),
  versions: z.boolean().default(true),
  manualEdit: z.boolean().default(true),
  format: z.boolean().default(true),
  outline: z.boolean().default(true),
  aiQuickPrompts: z.boolean().default(true),
  float: z.boolean().default(true),
  readAloud: z.boolean().default(true)
});
export type EditorToolbarVisibility = z.infer<
  typeof RawEditorToolbarVisibilitySchema
>;

const EditorToolbarVisibilitySchema =
  RawEditorToolbarVisibilitySchema.transform((visibility) =>
    normalizeEditorToolbarVisibility(visibility)
  );

const EditorToolbarAiActionModeSchema = z.enum(["send", "fill"]);
export type EditorToolbarAiActionMode = z.infer<
  typeof EditorToolbarAiActionModeSchema
>;

const EditorToolbarAiPromptSchema = z.object({
  id: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(EDITOR_TOOLBAR_AI_PROMPT_NAME_MAX_LENGTH),
  prompt: z
    .string()
    .trim()
    .min(1)
    .max(EDITOR_TOOLBAR_AI_PROMPT_CONTENT_MAX_LENGTH),
  mode: EditorToolbarAiActionModeSchema.default("send")
});
export type EditorToolbarAiPrompt = z.infer<typeof EditorToolbarAiPromptSchema>;

export const EditorToolbarSettingsSchema = z.object({
  visibility: EditorToolbarVisibilitySchema.default(
    createDefaultEditorToolbarVisibility
  ),
  aiPrompts: z
    .array(EditorToolbarAiPromptSchema)
    .max(EDITOR_TOOLBAR_AI_PROMPT_MAX_ITEMS)
    .refine(
      (items) => new Set(items.map(({ id }) => id)).size === items.length,
      "Editor toolbar AI prompt IDs must be unique."
    )
    .default(() => [])
});
export type EditorToolbarSettings = z.infer<typeof EditorToolbarSettingsSchema>;
