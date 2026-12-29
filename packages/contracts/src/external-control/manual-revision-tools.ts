import { z } from "zod";
import {
  MANUAL_REVISION_OVERALL_NOTE_LIMIT,
  MANUAL_REVISION_REASON_LIMIT,
  ManualRevisionRecordIdSchema,
  ManualRevisionRecordSchema,
  ManualRevisionRecordSummarySchema,
  ManualRevisionWorkspaceSchema
} from "../manual-revisions";
import { ExternalAgentModeSchema } from "./run-tools";

const IdSchema = z.string().trim().min(1).max(512);
const NonNegIntSchema = z.number().int().nonnegative();

export const ExternalGetManualRevisionsInputSchema = z
  .object({
    workId: IdSchema.describe("Target work id from list_works."),
    includeExperience: z
      .boolean()
      .optional()
      .describe(
        "Include distilled-experience.md content and revision. Defaults to true."
      ),
    includeRecords: z
      .boolean()
      .optional()
      .describe(
        "When false (default), returns summaries from index-cache.json. When true, returns full mr_*.md record details including changes."
      )
  })
  .strict();

export const ExternalManualRevisionExperienceResultSchema = z
  .object({
    exists: z.boolean(),
    content: z.string(),
    revision: z.string().min(1).nullable(),
    updatedAt: z.string().datetime().nullable()
  })
  .strict();

export const ExternalGetManualRevisionsResultSchema = z
  .object({
    workId: IdSchema,
    workspace: ManualRevisionWorkspaceSchema,
    experience: ExternalManualRevisionExperienceResultSchema.optional(),
    recordCount: NonNegIntSchema,
    records: z.array(
      z.union([ManualRevisionRecordSchema, ManualRevisionRecordSummarySchema])
    )
  })
  .strict();

export const ExternalWriteManualExperienceInputSchema = z
  .object({
    workId: IdSchema.describe("Target work id from list_works."),
    content: z
      .string()
      .describe("Full Markdown text for distilled-experience.md."),
    baseRevision: z
      .string()
      .min(1)
      .nullable()
      .optional()
      .describe(
        "Optional revision (updatedAt) from get_manual_revisions, or null when the file did not exist. Omit to overwrite unconditionally."
      )
  })
  .strict();

export const ExternalWriteManualExperienceResultSchema = z
  .object({
    workId: IdSchema,
    exists: z.boolean(),
    revision: z.string().min(1).nullable(),
    updatedAt: z.string().datetime().nullable(),
    characters: NonNegIntSchema
  })
  .strict();

export const ExternalManualRevisionStructuredChangeSchema = z
  .object({
    before: z.string(),
    after: z.string(),
    reason: z.string().max(MANUAL_REVISION_REASON_LIMIT).optional()
  })
  .strict();

export const ExternalManualRevisionStructuredRecordSchema = z
  .object({
    section: z.string().trim().min(1).max(200).optional(),
    title: z.string().trim().min(1).max(120),
    summary: z.string().max(MANUAL_REVISION_OVERALL_NOTE_LIMIT).optional(),
    beforeText: z.string().optional(),
    afterText: z.string().optional(),
    changes: z.array(ExternalManualRevisionStructuredChangeSchema).optional()
  })
  .strict();

export const ExternalImportManualRevisionsInputSchema = z
  .object({
    workId: IdSchema.describe("Target work id from list_works."),
    mode: z
      .enum(["append", "replace"])
      .describe(
        "append adds new records and appends experience; replace backs up existing records/experience to trash, clears old mr_*.md, and overwrites distilled-experience.md."
      ),
    sourceTitle: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe("Optional source label for imported records."),
    bundleMarkdown: z
      .string()
      .optional()
      .describe(
        "Standard DeepWrite exchange Markdown (distilled experience + <!-- dw:record=... --> blocks). Mutually exclusive with payload."
      ),
    payload: z
      .object({
        experience: z.string().optional(),
        records: z
          .array(ExternalManualRevisionStructuredRecordSchema)
          .optional()
      })
      .strict()
      .optional()
      .describe(
        "Structured JSON payload with optional experience and records. Mutually exclusive with bundleMarkdown."
      )
  })
  .strict();

export const ExternalImportManualRevisionsResultSchema = z
  .object({
    workId: IdSchema,
    mode: z.enum(["append", "replace"]),
    added: NonNegIntSchema,
    skipped: NonNegIntSchema,
    invalid: NonNegIntSchema,
    totalRecords: NonNegIntSchema,
    experienceUpdated: z.boolean(),
    experienceRevision: z.string().min(1).nullable(),
    trashId: IdSchema.optional()
  })
  .strict();

export const ExternalDeleteManualRevisionsInputSchema = z
  .object({
    workId: IdSchema.describe("Target work id from list_works."),
    recordIds: z
      .array(ManualRevisionRecordIdSchema)
      .min(1)
      .optional()
      .describe("Specific mr_* record ids to delete."),
    clearAllRecords: z
      .boolean()
      .optional()
      .describe("Delete every manual revision record of this work."),
    clearExperience: z
      .boolean()
      .optional()
      .describe("Clear distilled-experience.md of this work.")
  })
  .strict();

export const ExternalDeleteManualRevisionsResultSchema = z
  .object({
    workId: IdSchema,
    deletedRecordIds: z.array(ManualRevisionRecordIdSchema),
    deletedRecords: NonNegIntSchema,
    clearedExperience: z.boolean(),
    trashId: IdSchema.optional()
  })
  .strict();

export const ExternalRunManualRevisionOptimizeInputSchema = z
  .object({
    workId: IdSchema.describe("Target work id from list_works."),
    documentIds: z
      .array(IdSchema)
      .min(1)
      .max(100)
      .describe(
        "Document ids from get_work for the chapters or sections to refine using this work's manual revision experience."
      ),
    instruction: z
      .string()
      .trim()
      .max(4_000)
      .optional()
      .describe("Optional extra optimization guidance for this run."),
    sessionId: IdSchema.optional().describe(
      "Continue a returned sessionId on this work. Cannot combine with newConversation."
    ),
    newConversation: z
      .boolean()
      .optional()
      .describe(
        "Start a new conversation instead of continuing the current. Defaults to true when sessionId is omitted."
      ),
    mode: ExternalAgentModeSchema.optional().describe(
      "team runs the work's agent team and fails if it has none. normal runs the main agent alone. Omit to use the team when there is one."
    )
  })
  .strict();

export type ExternalGetManualRevisionsInput = z.infer<
  typeof ExternalGetManualRevisionsInputSchema
>;
export type ExternalGetManualRevisionsResult = z.infer<
  typeof ExternalGetManualRevisionsResultSchema
>;
export type ExternalWriteManualExperienceInput = z.infer<
  typeof ExternalWriteManualExperienceInputSchema
>;
export type ExternalWriteManualExperienceResult = z.infer<
  typeof ExternalWriteManualExperienceResultSchema
>;
export type ExternalImportManualRevisionsInput = z.infer<
  typeof ExternalImportManualRevisionsInputSchema
>;
export type ExternalImportManualRevisionsResult = z.infer<
  typeof ExternalImportManualRevisionsResultSchema
>;
export type ExternalDeleteManualRevisionsInput = z.infer<
  typeof ExternalDeleteManualRevisionsInputSchema
>;
export type ExternalDeleteManualRevisionsResult = z.infer<
  typeof ExternalDeleteManualRevisionsResultSchema
>;
export type ExternalRunManualRevisionOptimizeInput = z.infer<
  typeof ExternalRunManualRevisionOptimizeInputSchema
>;
