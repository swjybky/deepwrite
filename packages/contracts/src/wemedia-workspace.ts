import { z } from "zod";
import {
  WeMediaStageSchema,
  WeMediaStageIdSchema,
  WeMediaCustomStageIdSchema,
  WEMEDIA_STAGE_MAX_COUNT
} from "./wemedia-book";
import {
  CatalogIdSchema,
  CatalogTitleSchema,
  WeMediaBookGenreSchema
} from "./catalog/kinds";
import { BookImagePathSchema } from "./book-images";
import { SHORT_WORKSPACE_FILE_MAX_CHARACTERS } from "./expert-draft";
import {
  WRITING_CONTEXT_MAX_CHARACTERS,
  writingContextCharacterCount
} from "./writing-context";
import { AgentRuntimeRefSchema } from "./session/agent-event-identity";
const revision = z.string().regex(/^v1:\d+:[0-9a-f]{8}$/u);
const text = z.string().max(SHORT_WORKSPACE_FILE_MAX_CHARACTERS);
export const WeMediaStageSummarySchema = WeMediaStageSchema.safeExtend({
  enabled: z.literal(true),
  revision,
  characterCount: z.number().int().nonnegative(),
  content: text.optional()
});
export type WeMediaStageSummary = z.infer<typeof WeMediaStageSummarySchema>;
export const WeMediaWorkspaceSnapshotSchema = z
  .strictObject({
    id: CatalogIdSchema,
    title: CatalogTitleSchema,
    genre: WeMediaBookGenreSchema,
    projectRevision: z.number().int().nonnegative().optional(),
    stages: z
      .array(WeMediaStageSummarySchema)
      .min(1)
      .max(WEMEDIA_STAGE_MAX_COUNT),
    activeStageId: WeMediaStageIdSchema.optional(),
    agentsMd: z
      .string()
      .refine(
        (value) =>
          writingContextCharacterCount(value) <= WRITING_CONTEXT_MAX_CHARACTERS
      ),
    agentsMdRevision: revision.optional(),
    existingImagePaths: z.array(BookImagePathSchema)
  })
  .superRefine((snapshot, ctx) => {
    const ids = new Set(snapshot.stages.map((stage) => stage.id));
    if (
      !ids.has("body") ||
      ids.size !== snapshot.stages.length ||
      (snapshot.activeStageId && !ids.has(snapshot.activeStageId))
    )
      ctx.addIssue({
        code: "custom",
        message:
          "Expected unique enabled stages including body and the active stage."
      });
  });
export type WeMediaWorkspaceSnapshot = z.infer<
  typeof WeMediaWorkspaceSnapshotSchema
>;
export const WeMediaWorkspaceRuntimeContextSchema =
  WeMediaWorkspaceSnapshotSchema;
export type WeMediaWorkspaceRuntimeContext = WeMediaWorkspaceSnapshot;
const { title, description } = WeMediaStageSchema.shape;
export const WeMediaStageMutationProposalSchema = z.strictObject({
  kind: z.literal("wemedia-stage-mutation"),
  stageId: WeMediaStageIdSchema,
  title,
  beforeText: text,
  text,
  baseRevision: revision,
  meta: z
    .strictObject({
      title: title.optional(),
      description: description.optional(),
      move: z.enum(["up", "down"]).optional()
    })
    .optional()
});
export const WeMediaStageCreationProposalSchema = z.strictObject({
  kind: z.literal("wemedia-stage-creation"),
  stageId: WeMediaCustomStageIdSchema,
  title,
  description,
  content: text
});
export const WeMediaStageDeletionProposalSchema = z.strictObject({
  kind: z.literal("wemedia-stage-deletion"),
  stageId: WeMediaCustomStageIdSchema,
  title,
  deletedText: text,
  baseRevision: revision
});
export const WeMediaWritingContextMutationProposalSchema = z.strictObject({
  kind: z.literal("wemedia-writing-context-mutation"),
  title,
  beforeText: z.string().max(WRITING_CONTEXT_MAX_CHARACTERS * 2),
  text: z
    .string()
    .max(WRITING_CONTEXT_MAX_CHARACTERS * 2)
    .refine(
      (value) =>
        writingContextCharacterCount(value) <= WRITING_CONTEXT_MAX_CHARACTERS
    ),
  baseRevision: revision
});
export const WeMediaMutationTargetSchema = z.discriminatedUnion("kind", [
  WeMediaStageMutationProposalSchema,
  WeMediaStageCreationProposalSchema,
  WeMediaStageDeletionProposalSchema,
  WeMediaWritingContextMutationProposalSchema
]);
export type WeMediaMutationTarget = z.infer<typeof WeMediaMutationTargetSchema>;
export const WeMediaWorkspaceMutationPayloadSchema = z.strictObject({
  sessionId: z.string().min(1),
  runId: z.string().min(1),
  toolCallId: z.string().min(1),
  workspaceId: CatalogIdSchema,
  summary: z.string().min(1).max(1000),
  baseProjectRevision: z.number().int().nonnegative().optional(),
  target: WeMediaMutationTargetSchema,
  runtime: AgentRuntimeRefSchema
});
export type WeMediaWorkspaceMutationPayload = z.infer<
  typeof WeMediaWorkspaceMutationPayloadSchema
>;

export type WeMediaStageMutationProposal = z.infer<
  typeof WeMediaStageMutationProposalSchema
>;
export type WeMediaStageCreationProposal = z.infer<
  typeof WeMediaStageCreationProposalSchema
>;
export type WeMediaWritingContextMutationProposal = z.infer<
  typeof WeMediaWritingContextMutationProposalSchema
>;
export type WeMediaStageDeletionProposal = z.infer<
  typeof WeMediaStageDeletionProposalSchema
>;
