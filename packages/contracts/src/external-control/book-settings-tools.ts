import { z } from "zod";
import { AgentTeamWorkspaceTypeSchema } from "../agent-team-catalog";
import { LinkedAgentTeamIdsSchema } from "../agent-team-book-binding";
import {
  LinkedMaterialIdsByKindSchema,
  LinkedResourceEntriesByLibraryInputSchema,
  LinkedResourceEntriesByLibrarySchema,
  LinkedSkillIdsByKindSchema,
  UniqueIdListSchema
} from "../catalog";
import { MYSTERY_AGENTS_MD_MAX_CHARACTERS } from "../mystery";
import { LongLinkedResourceStageScopesSchema } from "../long-workspace";

const WorkIdSchema = z.string().trim().min(1).max(512);
const BaseRevisionSchema = z.string().min(1).max(256);
const WorkInputSchema = z
  .object({
    workId: WorkIdSchema.describe("Work id from list_works.")
  })
  .strict();

export const ExternalGetWorkContextInputSchema = WorkInputSchema;
export type ExternalGetWorkContextInput = z.infer<
  typeof ExternalGetWorkContextInputSchema
>;

export const ExternalUpdateWorkContextInputSchema = WorkInputSchema.extend({
  content: z
    .string()
    .max(MYSTERY_AGENTS_MD_MAX_CHARACTERS)
    .describe("Complete replacement book context (AGENTS.md)."),
  baseRevision: BaseRevisionSchema.describe("Revision from get_work_context.")
}).strict();
export type ExternalUpdateWorkContextInput = z.infer<
  typeof ExternalUpdateWorkContextInputSchema
>;

export const ExternalWorkContextSchema = z
  .object({
    workId: WorkIdSchema,
    type: AgentTeamWorkspaceTypeSchema,
    content: z.string(),
    truncated: z.boolean(),
    revision: BaseRevisionSchema
  })
  .strict();
export type ExternalWorkContext = z.infer<typeof ExternalWorkContextSchema>;

export const ExternalGetWorkBindingsInputSchema = WorkInputSchema;
export type ExternalGetWorkBindingsInput = z.infer<
  typeof ExternalGetWorkBindingsInputSchema
>;

export const ExternalUpdateWorkBindingsInputSchema = WorkInputSchema.extend({
  baseRevision: BaseRevisionSchema.describe("Revision from get_work_bindings."),
  linkedMaterialLibraryIds: UniqueIdListSchema.optional().describe(
    "Complete replacement material library IDs; empty clears all materials. Omit to preserve current bindings."
  ),
  linkedSkillLibraryIds: UniqueIdListSchema.optional().describe(
    "Complete replacement skill library IDs; empty clears all skills. Omit to preserve current bindings."
  ),
  linkedMaterialEntries:
    LinkedResourceEntriesByLibraryInputSchema.optional().describe(
      "Complete replacement per-library material entry IDs; empty clears all single-entry material bindings. Omit to preserve current bindings."
    ),
  linkedSkillEntries:
    LinkedResourceEntriesByLibraryInputSchema.optional().describe(
      "Complete replacement per-library skill entry IDs; empty clears all single-entry skill bindings. Omit to preserve current bindings."
    ),
  teamIds: LinkedAgentTeamIdsSchema.optional().describe(
    "Complete ordered list of explicitly bound teams; empty restores the default enabled team. Update separately from library bindings."
  )
})
  .strict()
  .refine(
    ({
      linkedMaterialLibraryIds,
      linkedSkillLibraryIds,
      linkedMaterialEntries,
      linkedSkillEntries,
      teamIds
    }) => {
      const hasResourcePatch =
        linkedMaterialLibraryIds !== undefined ||
        linkedSkillLibraryIds !== undefined ||
        linkedMaterialEntries !== undefined ||
        linkedSkillEntries !== undefined;
      return teamIds === undefined ? hasResourcePatch : !hasResourcePatch;
    },
    "Provide material and/or skill bindings, or teamIds alone."
  );
export type ExternalUpdateWorkBindingsInput = z.infer<
  typeof ExternalUpdateWorkBindingsInputSchema
>;

export const ExternalWorkBindingsSchema = z
  .object({
    workId: WorkIdSchema,
    type: AgentTeamWorkspaceTypeSchema,
    linkedMaterialLibraryIds: UniqueIdListSchema,
    linkedSkillLibraryIds: UniqueIdListSchema,
    linkedMaterialIdsByKind: LinkedMaterialIdsByKindSchema.optional(),
    linkedSkillIdsByKind: LinkedSkillIdsByKindSchema.optional(),
    linkedMaterialEntries: LinkedResourceEntriesByLibrarySchema.optional(),
    linkedSkillEntries: LinkedResourceEntriesByLibrarySchema.optional(),
    linkedResourceStageScopes: LongLinkedResourceStageScopesSchema.optional(),
    teamIds: LinkedAgentTeamIdsSchema,
    effectiveTeamIds: LinkedAgentTeamIdsSchema,
    teamSource: z.enum(["enabled", "bound"]),
    revision: BaseRevisionSchema
  })
  .strict();
export type ExternalWorkBindings = z.infer<typeof ExternalWorkBindingsSchema>;
