import { z } from "zod";
import {
  DwPresetInvalidFileSchema,
  DwPresetSummarySchema
} from "../dw-preset-commands";
import { DwPresetIdSchema, DwPresetSchema } from "../dw-preset";
import { DwPresetTestRunResultSchema } from "../dw-preset-test-run";
import { ThinkingLevelSchema } from "../model-configuration";

const PresetIdSchema = DwPresetIdSchema.describe(
  "Preset id from list_presets."
);
const BaseRevisionSchema = z
  .string()
  .min(1)
  .max(256)
  .describe("revision returned when this preset or team was last read.");
const PresetObjectSchema = z
  .record(z.string(), z.unknown())
  .describe(
    "A complete preset object in the format list_presets returns (format deepwrite.dw-preset, schemaVersion 1)."
  );
const VariantChoicesSchema = z
  .record(DwPresetIdSchema, DwPresetIdSchema.nullable())
  .describe(
    "Group id → variant id, or null for no variant in that group. Groups left out follow the mode's own selection."
  );

export const ExternalListPresetsInputSchema = z
  .object({
    presetId: PresetIdSchema.optional().describe(
      "Also return this preset's full content and revision."
    )
  })
  .strict();

export const ExternalSavePresetInputSchema = z
  .object({
    presetId: PresetIdSchema,
    preset: PresetObjectSchema,
    baseRevision: BaseRevisionSchema
  })
  .strict();

export const ExternalManagePresetInputSchema = z
  .object({
    action: z
      .enum(["create", "duplicate", "import", "delete"])
      .describe(
        "create makes a blank preset. import adds a preset object, renaming it when its id or name is taken. delete moves it to the preset trash."
      ),
    presetId: PresetIdSchema.optional().describe(
      "Required for duplicate and delete."
    ),
    name: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .optional()
      .describe("Name for create."),
    preset: PresetObjectSchema.optional().describe("Preset object for import.")
  })
  .strict();

const WorldTextSchema = z.string().max(20_000);

export const ExternalPresetTestInputSchema = z
  .object({
    action: z
      .enum(["start", "get", "stop"])
      .describe(
        "start begins a trial run and returns testId at once; get reads its status and result; stop cancels it."
      ),
    testId: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe("testId from start. Required for get and stop."),
    presetId: PresetIdSchema.optional().describe("Required for start."),
    mode: DwPresetIdSchema.optional().describe(
      "Mode id for start. Defaults to the preset's first mode."
    ),
    variants: VariantChoicesSchema.optional(),
    sample: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .optional()
      .describe(
        "Name of one of the preset's saved samples to use as the world. world fields given as well override the sample's."
      ),
    world: z
      .object({
        rules: WorldTextSchema.optional(),
        characters: WorldTextSchema.optional(),
        entries: WorldTextSchema.optional(),
        state: WorldTextSchema.optional(),
        previous: WorldTextSchema.optional(),
        task: WorldTextSchema.optional()
      })
      .strict()
      .optional()
      .describe(
        "World pack for start: the task plus whatever world inputs the mode requires."
      ),
    modelId: z
      .string()
      .trim()
      .min(1)
      .max(240)
      .optional()
      .describe(
        "Model id for start. Defaults to the model DeepWrite uses for its agent."
      )
  })
  .strict();

export const ExternalManageTeamPresetMemberInputSchema = z
  .object({
    action: z
      .enum(["add", "update", "configure"])
      .describe(
        "add copies a library preset into the team as a new member. update refreshes a member's copy to the library's latest version. configure changes a member's default mode and variant overrides."
      ),
    teamId: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe("Team id from list_agent_teams."),
    memberId: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe(
        "Preset member id from the team settings. Required for update and configure."
      ),
    presetId: PresetIdSchema.optional().describe("Required for add."),
    parentAgentId: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe(
        "For add: which main agent gets the member, as settings.teams[].parentAgentId names it. Defaults to the first."
      ),
    name: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .optional()
      .describe("Member name for add. Defaults to the preset's name."),
    description: z
      .string()
      .trim()
      .min(1)
      .max(1_000)
      .optional()
      .describe(
        "For add: when the main agent should call this member. Defaults to the preset's description."
      ),
    defaultMode: DwPresetIdSchema.optional().describe(
      "Mode id for add and configure. add defaults to the first enabled mode."
    ),
    enabledModes: z
      .array(DwPresetIdSchema)
      .min(1)
      .optional()
      .describe(
        "For add and configure: mode ids the main agent may route this member to; modes left out are not offered. Omit on add to enable every mode. configure replaces the whole list; a default mode outside it moves to its first mode."
      ),
    variantOverrides: VariantChoicesSchema.optional().describe(
      "For add and configure: group id → variant id (or null) that replaces the mode's choice. configure replaces the whole map."
    ),
    modelId: z
      .string()
      .trim()
      .min(1)
      .max(240)
      .optional()
      .describe(
        "For add: a fixed model for this member. Omit to follow the main agent's model."
      ),
    thinkingLevel: ThinkingLevelSchema.optional().describe(
      "For add with modelId: thinking level."
    )
  })
  .strict();

export type ExternalListPresetsInput = z.infer<
  typeof ExternalListPresetsInputSchema
>;
export type ExternalSavePresetInput = z.infer<
  typeof ExternalSavePresetInputSchema
>;
export type ExternalManagePresetInput = z.infer<
  typeof ExternalManagePresetInputSchema
>;
export type ExternalPresetTestInput = z.infer<
  typeof ExternalPresetTestInputSchema
>;
export type ExternalManageTeamPresetMemberInput = z.infer<
  typeof ExternalManageTeamPresetMemberInputSchema
>;

export const ExternalListPresetsResultSchema = z
  .object({
    presets: z.array(DwPresetSummarySchema),
    /** Files in the preset folder that could not be read as presets. */
    invalid: z.array(DwPresetInvalidFileSchema),
    preset: z
      .object({
        content: DwPresetSchema,
        /** Pass back as baseRevision when saving. */
        revision: z.string().min(1)
      })
      .strict()
      .optional()
  })
  .strict();

export const ExternalPresetMutationResultSchema = z
  .object({
    id: DwPresetIdSchema,
    title: z.string().min(1),
    revision: z.string().min(1).optional(),
    /** True when import had to give the preset a new id or name. */
    renamed: z.boolean().optional(),
    trashId: z.string().min(1).optional()
  })
  .strict();

export const ExternalPresetTestResultSchema = z
  .object({
    testId: z.string().min(1),
    presetId: DwPresetIdSchema,
    status: z.enum(["running", "completed", "failed", "stopped"]),
    /** The run's output once it is no longer running. */
    result: DwPresetTestRunResultSchema.optional(),
    error: z.string().optional()
  })
  .strict();

export const ExternalTeamPresetMemberResultSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    /** The team's new revision, for save_agent_team. */
    revision: z.string().min(1),
    presetVersion: z.number().int().positive(),
    /** update only: the old default mode is gone, so the first mode is used. */
    defaultModeReset: z.boolean().optional(),
    /** update only: names of groups whose overrides no longer apply. */
    droppedOverrides: z.array(z.string()).optional(),
    /** update only: names of enabled modes the new version no longer has. */
    droppedModes: z.array(z.string()).optional()
  })
  .strict();
