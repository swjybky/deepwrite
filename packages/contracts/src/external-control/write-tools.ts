import { z } from "zod";
import { LibraryManagementScopeSchema } from "../library-management-scope";
import { AcademicBookSubtypeSchema } from "../academic-book";
import {
  ManualRevisionRecordSchema,
  ManualRevisionWorkspaceSchema
} from "../manual-revisions";
import { AcademicCitationStyleSchema } from "../academic-citation-style";
import { AgentTeamWorkspaceTypeSchema } from "../agent-team-catalog";
import { SHORT_BOOK_GENRES, WEMEDIA_BOOK_GENRES } from "../catalog";
import { MYSTERY_BOOK_GENRES } from "../mystery";

const IdSchema = z.string().trim().min(1).max(512);
const TitleSchema = z.string().trim().min(1).max(256);
const WorkTypeSchema = z.enum([
  "short",
  "script",
  "long",
  "wemedia",
  "academic",
  "mystery"
]);
const LibraryDomainSchema = z.enum(["material", "skill"]);
/** Matches the store limit on one Markdown file. */
const ContentSchema = z.string().max(16 * 1024 * 1024);
const BaseRevisionSchema = z
  .string()
  .min(1)
  .max(256)
  .describe("revision returned when this text was last read.");

export const ExternalWriteDocumentInputSchema = z
  .object({
    workId: IdSchema.describe("Work id from list_works."),
    documentId: IdSchema.describe("Document id from get_work."),
    content: ContentSchema.describe("The document's complete new text."),
    baseRevision: BaseRevisionSchema
  })
  .strict();

export const ExternalManageDocumentInputSchema = z
  .object({
    action: z
      .enum([
        "create",
        "rename",
        "move",
        "duplicate",
        "enable",
        "disable",
        "delete"
      ])
      .describe(
        "create adds a manuscript section or custom WeMedia stage. rename applies to any document or WeMedia stage (optional description updates a WeMedia stage description). move, duplicate and delete apply to manuscript sections and WeMedia stages (builtin WeMedia stages cannot be deleted). enable and disable toggle WeMedia stages (body must stay enabled)."
      ),
    workId: IdSchema.describe("A short, script, wemedia or academic work id."),
    documentId: IdSchema.optional().describe(
      "Target document or stage. Required except for create, where it places the new section or custom WeMedia stage after this one."
    ),
    description: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .optional()
      .describe("WeMedia stage description for create or rename."),
    chapterId: IdSchema.optional().describe(
      "Optional academic chapter id for create."
    ),
    title: TitleSchema.optional().describe("Title for create and rename."),
    direction: z.enum(["up", "down"]).optional().describe("Direction for move.")
  })
  .strict();

export const ExternalManageWorkInputSchema = z
  .object({
    action: z.enum(["create", "rename", "duplicate", "delete"]),
    workId: IdSchema.optional().describe("Required except for create."),
    type: WorkTypeSchema.optional().describe("Work type for create."),
    title: TitleSchema.optional().describe("Title for create and rename."),
    genre: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe(
        `Genre for create when type is short, script, wemedia, mystery or long. Short and script works must use one of: ${SHORT_BOOK_GENRES.join(", ")}. WeMedia works must use one of: ${WEMEDIA_BOOK_GENRES.join(", ")}. Mystery works must use one of: ${MYSTERY_BOOK_GENRES.join(", ")}. Long works take any short label.`
      ),
    subtype: AcademicBookSubtypeSchema.optional().describe(
      "Academic subtype for create when type is academic. Default empirical_paper."
    ),
    citationStyle: AcademicCitationStyleSchema.optional().describe(
      "Citation style for create when type is academic. Default gbt7714."
    )
  })
  .strict();

export const ExternalWriteEntryInputSchema = z
  .object({
    libraryId: IdSchema.describe("Library id from list_libraries."),
    entryId: IdSchema.describe("Entry id from get_library."),
    content: ContentSchema.describe("The entry's complete new text."),
    baseRevision: BaseRevisionSchema
  })
  .strict();

export const ExternalManageEntryInputSchema = z
  .object({
    action: z.enum(["create", "rename", "move", "duplicate", "delete"]),
    libraryId: IdSchema.describe("Library id from list_libraries."),
    entryId: IdSchema.optional().describe("Required except for create."),
    title: TitleSchema.optional().describe("Title for create and rename."),
    content: ContentSchema.optional().describe("Text for create."),
    stageId: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe("Category for create and move."),
    targetLibraryId: IdSchema.optional().describe(
      "Destination library for move. Must be the same domain."
    )
  })
  .strict();

export const ExternalManageLibraryInputSchema = z
  .object({
    action: z.enum(["create", "rename", "duplicate", "delete"]),
    libraryId: IdSchema.optional().describe("Required except for create."),
    domain: LibraryDomainSchema.optional().describe("Domain for create."),
    title: TitleSchema.optional().describe("Title for create and rename."),
    kind: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe("Library kind for create, such as character or general.")
  })
  .strict();

const TeamIdSchema = z.string().trim().min(1).max(120);

export const ExternalSaveAgentTeamInputSchema = z
  .object({
    teamId: TeamIdSchema.describe("Team id from list_agent_teams."),
    settings: z
      .record(z.string(), z.unknown())
      .describe("The team's complete settings, edited from list_agent_teams."),
    baseRevision: BaseRevisionSchema
  })
  .strict();

export const ExternalManageAgentTeamInputSchema = z
  .object({
    action: z.enum(["create", "rename", "enable", "disable", "delete"]),
    teamId: TeamIdSchema.optional().describe("Required except for create."),
    type: AgentTeamWorkspaceTypeSchema.optional().describe(
      "Work type for create."
    ),
    name: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe("Name for create and rename.")
  })
  .strict();

export const ExternalListTrashInputSchema = z.object({}).strict();

export const ExternalRestoreTrashItemInputSchema = z
  .object({ trashId: IdSchema.describe("Id from list_trash.") })
  .strict();

export type ExternalWriteDocumentInput = z.infer<
  typeof ExternalWriteDocumentInputSchema
>;
export type ExternalManageDocumentInput = z.infer<
  typeof ExternalManageDocumentInputSchema
>;
export type ExternalManageWorkInput = z.infer<
  typeof ExternalManageWorkInputSchema
>;
export type ExternalWriteEntryInput = z.infer<
  typeof ExternalWriteEntryInputSchema
>;
export type ExternalManageEntryInput = z.infer<
  typeof ExternalManageEntryInputSchema
>;
export type ExternalManageLibraryInput = z.infer<
  typeof ExternalManageLibraryInputSchema
>;
export type ExternalSaveAgentTeamInput = z.infer<
  typeof ExternalSaveAgentTeamInputSchema
>;
export type ExternalManageAgentTeamInput = z.infer<
  typeof ExternalManageAgentTeamInputSchema
>;
export type ExternalRestoreTrashItemInput = z.infer<
  typeof ExternalRestoreTrashItemInputSchema
>;

export const ExternalMutationResultSchema = z
  .object({
    id: IdSchema.optional(),
    title: z.string().min(1).optional(),
    /** Pass as baseRevision to write the same text again. */
    revision: z.string().min(1).optional(),
    /** Present after a delete; restores it through restore_trash_item. */
    trashId: IdSchema.optional()
  })
  .strict();
export type ExternalMutationResult = z.infer<
  typeof ExternalMutationResultSchema
>;

export const TRASH_RETENTION_DAYS = 30;
const TrashBaseSchema = z.object({
  id: IdSchema,
  title: z.string().min(1),
  deletedAt: z.string().datetime(),
  client: z.string().min(1)
});

/**
 * Sections and entries are saved here before deletion. Projects are only taken
 * off the list: their folders stay put, so a project record holds just a path.
 */
export const ExternalTrashRecordSchema = z.discriminatedUnion("kind", [
  TrashBaseSchema.extend({
    kind: z.literal("section"),
    structure: z
      .discriminatedUnion("type", [
        z.object({ type: z.literal("long"), restorePointId: IdSchema }),
        z.object({ type: z.literal("mystery"), roundId: IdSchema }),
        z.object({
          type: z.literal("academic-card"),
          cardId: IdSchema,
          citeKey: z.string(),
          cardType: z.string()
        })
      ])
      .optional(),
    bookId: IdSchema,
    bookType: z.enum(["short", "script", "wemedia", "academic"]).optional(),
    stageDescription: z.string().optional(),
    stageId: IdSchema.optional(),
    brief: z.string().optional(),
    body: z.string(),
    state: z.string().optional(),
    characterState: z.string().default(""),
    chapterId: IdSchema.optional(),
    wordCountRequirement: z.string().optional()
  }),
  TrashBaseSchema.extend({
    kind: z.literal("entry"),
    managementScope: LibraryManagementScopeSchema.optional(),
    domain: LibraryDomainSchema,
    libraryId: IdSchema,
    stageId: z.string().min(1),
    content: z.string()
  }),
  TrashBaseSchema.extend({
    kind: z.literal("team"),
    workspaceType: AgentTeamWorkspaceTypeSchema,
    settings: z.unknown()
  }),
  TrashBaseSchema.extend({
    kind: z.literal("project"),
    managementScope: LibraryManagementScopeSchema.optional(),
    domain: z.enum(["book", "long", "mystery", "material", "skill"]),
    projectId: IdSchema,
    projectDirectory: z.string().min(1)
  }),
  TrashBaseSchema.extend({
    kind: z.literal("manual_revisions"),
    workId: IdSchema,
    workspace: ManualRevisionWorkspaceSchema,
    experience: z.string().nullable(),
    records: z.array(z.string()).default([]),
    nativeRecords: z.array(ManualRevisionRecordSchema).optional()
  })
]);
export type ExternalTrashRecord = z.infer<typeof ExternalTrashRecordSchema>;

export const ExternalListTrashResultSchema = z
  .object({
    items: z.array(
      z
        .object({
          trashId: IdSchema,
          kind: z.enum([
            "section",
            "entry",
            "team",
            "project",
            "preset",
            "manual_revisions"
          ]),
          title: z.string().min(1),
          deletedAt: z.string().datetime(),
          /** Null for projects and presets, which never expire. */
          expiresAt: z.string().datetime().nullable()
        })
        .strict()
    )
  })
  .strict();
