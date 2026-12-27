import { z } from "zod";
import {
  BodyTextFormatsSchema,
  createDefaultBodyTextFormats
} from "./body-text-format";
import {
  EditorToolbarSettingsSchema,
  createDefaultEditorToolbarSettings
} from "./editor-toolbar";
import { EnvelopeBaseSchema } from "./envelope";
import { ContextCompactionSettingsSchema } from "./session/context-compaction-state";
import { createDefaultContextCompactionSettings } from "./session/context-compaction-defaults";
import { ExternalAgentSelectionSchema } from "./session/external-agent";
import {
  createDefaultMoreFeaturesSettings,
  MoreFeaturesSettingsSchema,
  migrateSidebarSettings
} from "./more-features-settings";
import {
  PROMPT_TEXT_ATTACHMENT_DEFAULT_CONTENT_LENGTH,
  PROMPT_TEXT_ATTACHMENT_MAX_CONTENT_LENGTH
} from "./session/attachments";

/** Chinese prose is estimated at roughly one token per character. */
import {
  maxTextAttachmentCharactersForBudget,
  resolveEffectiveTextViewMode
} from "./renderer-primitives";
export {
  createDefaultGeneralSettings,
  maxTextAttachmentCharactersForBudget
} from "./renderer-primitives";

const GeneralPermissionModeSchema = z.enum([
  "request-approval",
  "auto-approve"
]);
export type GeneralPermissionMode = z.infer<typeof GeneralPermissionModeSchema>;

export const AppLanguageSchema = z.enum(["auto", "zh-CN", "en-US"]);
export type AppLanguage = z.infer<typeof AppLanguageSchema>;

const WorkspacePaneLayoutSchema = z.enum(["agent-editor", "editor-agent"]);
export type WorkspacePaneLayout = z.infer<typeof WorkspacePaneLayoutSchema>;

export const TextViewModeSchema = z.enum(["edit", "preview"]);
export type TextViewMode = z.infer<typeof TextViewModeSchema>;

export const SidebarVisibilitySchema = z
  .object({
    moreFeatures: z.boolean().default(true)
  })
  .strict();
export type SidebarVisibility = z.infer<typeof SidebarVisibilitySchema>;

const CurrentGeneralSettingsSchema = z
  .object({
    permissionMode: GeneralPermissionModeSchema,
    autoSave: z.boolean(),
    versionHistoryEnabled: z.boolean().default(false),
    language: AppLanguageSchema,
    showInMenuBar: z.boolean(),
    /** Show a system notification when an agent run or a task settles. */
    taskNotification: z.boolean().default(false),
    /** Lets local MCP clients operate the running app; off until opted in. */
    externalControlEnabled: z.boolean().default(false),
    showContextUsage: z.boolean().default(true),
    textAttachmentMaxCharacters: z
      .number()
      .int()
      .min(1_000)
      .max(PROMPT_TEXT_ATTACHMENT_MAX_CONTENT_LENGTH)
      .default(PROMPT_TEXT_ATTACHMENT_DEFAULT_CONTENT_LENGTH),
    contextCompaction: ContextCompactionSettingsSchema.default(
      createDefaultContextCompactionSettings
    ),
    useNetworkProxy: z.boolean().default(false),
    experimentalAntigravity: z.boolean().default(true),
    experimentalAntigravitySystemProxy: z.boolean().default(true),
    /** No longer switchable: profiles that once turned it off read as on. */
    experimentalDwPreset: z
      .boolean()
      .default(true)
      .transform((): boolean => true),
    /** Starts new works on this agent; null keeps the default custom model. */
    defaultExternalAgent: ExternalAgentSelectionSchema.nullable()
      .default(null)
      .catch(null),
    workspacePaneLayout: WorkspacePaneLayoutSchema.default("agent-editor"),
    defaultTextViewMode: TextViewModeSchema.default("edit"),
    bodyTextFormats: BodyTextFormatsSchema.default(
      createDefaultBodyTextFormats
    ),
    editorToolbar: EditorToolbarSettingsSchema.default(
      createDefaultEditorToolbarSettings
    ),
    sidebarVisibility: SidebarVisibilitySchema.prefault({}),
    moreFeatures: MoreFeaturesSettingsSchema.default(
      createDefaultMoreFeaturesSettings
    )
  })
  .transform((settings) => ({
    ...settings,
    defaultTextViewMode: resolveEffectiveTextViewMode(
      settings.defaultTextViewMode,
      settings.editorToolbar.visibility
    ),
    textAttachmentMaxCharacters: Math.min(
      settings.textAttachmentMaxCharacters,
      maxTextAttachmentCharactersForBudget(
        settings.contextCompaction.budgetTokens
      )
    )
  }));

export const GeneralSettingsSchema = z.preprocess(
  migrateSidebarSettings,
  CurrentGeneralSettingsSchema
);
export type GeneralSettings = z.infer<typeof GeneralSettingsSchema>;

export const GeneralSettingsSnapshotSchema = z.object({
  persisted: z.boolean(),
  settings: GeneralSettingsSchema
});
export type GeneralSettingsSnapshot = z.infer<
  typeof GeneralSettingsSnapshotSchema
>;

export const GeneralSettingsListCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("generalSettings.list"),
    payload: z.object({})
  });

export const GeneralSettingsSaveCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("generalSettings.save"),
    payload: GeneralSettingsSchema
  });

/** Main alone decides the destination, so no URL crosses this boundary. */
export const GeneralSettingsOpenNotificationSettingsCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("generalSettings.openNotificationSettings"),
    payload: z.object({}).strict()
  });
