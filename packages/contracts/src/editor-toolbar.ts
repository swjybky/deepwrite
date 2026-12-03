import { z } from "zod";

export const EDITOR_TOOLBAR_BUTTON_IDS = [
  "edit",
  "preview",
  "undo",
  "redo",
  "find",
  "replace",
  "versions",
  "format",
  "outline",
  "aiQuickPrompts"
] as const;

export const EditorToolbarButtonIdSchema = z.enum(EDITOR_TOOLBAR_BUTTON_IDS);
export type EditorToolbarButtonId = z.infer<typeof EditorToolbarButtonIdSchema>;

export const EditorToolbarVisibilitySchema = z.object({
  edit: z.boolean().default(true),
  preview: z.boolean().default(true),
  undo: z.boolean().default(true),
  redo: z.boolean().default(true),
  find: z.boolean().default(true),
  replace: z.boolean().default(true),
  versions: z.boolean().default(true),
  format: z.boolean().default(true),
  outline: z.boolean().default(true),
  aiQuickPrompts: z.boolean().default(true)
});
export type EditorToolbarVisibility = z.infer<
  typeof EditorToolbarVisibilitySchema
>;

export function createDefaultEditorToolbarVisibility(): EditorToolbarVisibility {
  return {
    edit: true,
    preview: true,
    undo: true,
    redo: true,
    find: true,
    replace: true,
    versions: true,
    format: true,
    outline: true,
    aiQuickPrompts: true
  };
}

export const EditorToolbarAiActionModeSchema = z.enum(["send", "fill"]);
export type EditorToolbarAiActionMode = z.infer<
  typeof EditorToolbarAiActionModeSchema
>;

export const EDITOR_TOOLBAR_AI_PROMPT_MAX_ITEMS = 50;
export const EDITOR_TOOLBAR_AI_PROMPT_NAME_MAX_LENGTH = 60;
export const EDITOR_TOOLBAR_AI_PROMPT_CONTENT_MAX_LENGTH = 8_000;

export const EditorToolbarAiPromptSchema = z.object({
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

export function createDefaultEditorToolbarSettings(): EditorToolbarSettings {
  return {
    visibility: createDefaultEditorToolbarVisibility(),
    aiPrompts: []
  };
}
