import { z } from "zod";
import {
  CatalogDocumentSchema,
  CatalogIdSchema,
  CatalogTitleSchema,
  CatalogProjectContentPathSchema,
  TimestampSchema,
  WeMediaBookGenreSchema,
  LinkedMaterialIdsByKindSchema,
  LinkedSkillIdsByKindSchema,
  LinkedMaterialIdsByKindInputSchema,
  LinkedSkillIdsByKindInputSchema
} from "./catalog/kinds";
import {
  LinkedResourceEntriesByLibraryInputSchema,
  LinkedResourceEntriesByLibrarySchema
} from "./catalog/resource-bindings";
import { SHORT_WORKSPACE_FILE_MAX_CHARACTERS } from "./expert-draft";

export const WEMEDIA_STAGE_MAX_COUNT = 16;
export const WeMediaStageRoleSchema = z.enum([
  "topic",
  "outline",
  "body",
  "custom"
]);
const builtinIds = ["topic", "outline", "body"] as const;
export function isBuiltinWeMediaStageId(
  id: string
): id is (typeof builtinIds)[number] {
  return builtinIds.some((value) => value === id);
}
export const WeMediaCustomStageIdSchema = z
  .string()
  .trim()
  .max(120)
  .regex(
    /^stage_[a-zA-Z0-9_-]+$/u,
    "Custom stages require a stage_ id. Builtin stages cannot be deleted."
  );
export const WeMediaStageIdSchema = z.union([
  z.enum(builtinIds),
  WeMediaCustomStageIdSchema
]);
const title = z.string().trim().min(1).max(60);
const description = z.string().trim().min(1).max(2000);
export const WeMediaStageSchema = z
  .strictObject({
    id: WeMediaStageIdSchema,
    title,
    role: WeMediaStageRoleSchema,
    description,
    enabled: z.boolean(),
    builtin: z.boolean()
  })
  .superRefine((stage, ctx) => {
    const builtin = isBuiltinWeMediaStageId(stage.id);
    if (
      stage.builtin !== builtin ||
      stage.role !== (builtin ? stage.id : "custom")
    )
      ctx.addIssue({
        code: "custom",
        message: "Stage role and builtin flag must match its id."
      });
    if (stage.id === "body" && !stage.enabled)
      ctx.addIssue({
        code: "custom",
        message: "The body stage must remain enabled."
      });
  });
export type WeMediaStage = z.infer<typeof WeMediaStageSchema>;
export const WeMediaStagesSchema = z
  .array(WeMediaStageSchema)
  .min(3)
  .max(WEMEDIA_STAGE_MAX_COUNT)
  .superRefine((stages, ctx) => {
    for (const key of ["id", "title"] as const) {
      const keys = stages.map((s) => s[key].normalize("NFKC").toLowerCase());
      if (new Set(keys).size !== keys.length)
        ctx.addIssue({ code: "custom", message: "Duplicate stage " + key });
    }
    for (const id of builtinIds)
      if (!stages.some((stage) => stage.id === id))
        ctx.addIssue({
          code: "custom",
          message: "Missing builtin stage: " + id
        });
  });
export { DEFAULT_WEMEDIA_STAGES } from "./renderer-primitives";
export const DEFAULT_WEMEDIA_STAGE_TEMPLATES = {
  topic:
    "> 可在此明确目标读者、核心观点、切入角度，以及支撑文章的案例与数据资料（建议保留来源出处）。",
  outline:
    "> 可在此整理备选标题、开头思路、主体论点推进与结尾方向；也可直接让自媒体智能体协助起草提纲。",
  body: "> 在此撰写正文内容；需要插图时可直接粘贴或拖入图片，或由智能体插入配图建议占位。"
} as const;
const common = {
  id: CatalogIdSchema,
  title: CatalogTitleSchema,
  bookType: z.literal("wemedia"),
  genre: WeMediaBookGenreSchema,
  status: z.enum(["editing", "completed"]),
  linkedMaterialIdsByKind: LinkedMaterialIdsByKindSchema,
  linkedSkillIdsByKind: LinkedSkillIdsByKindSchema,
  linkedMaterialEntries: LinkedResourceEntriesByLibrarySchema.optional(),
  linkedSkillEntries: LinkedResourceEntriesByLibrarySchema.optional(),
  stages: WeMediaStagesSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema
};
type State = {
  stages: WeMediaStage[];
  documents: { id: string; title: string }[];
};
export function validateWeMediaBookState(
  book: State,
  ctx: z.core.$RefinementCtx<unknown>
) {
  const docs = new Map(book.documents.map((doc) => [doc.id, doc.title]));
  if (
    book.documents.length !== book.stages.length ||
    book.stages.some((stage) => docs.get(stage.id) !== stage.title)
  )
    ctx.addIssue({
      code: "custom",
      path: ["documents"],
      message:
        "Each stage must have exactly one matching document id and title."
    });
}
export function validateWeMediaBookManifestFiles(
  book: Omit<State, "documents"> & {
    documents: { id: string; title: string; path: string }[];
  },
  ctx: z.core.$RefinementCtx<unknown>
) {
  validateWeMediaBookState(book, ctx);
  for (const [index, doc] of book.documents.entries())
    if (doc.path !== "stages/" + doc.id + ".md")
      ctx.addIssue({
        code: "custom",
        path: ["documents", index, "path"],
        message: "Expected a unique stages/<id>.md file."
      });
}
const revision = z.number().int().nonnegative();
export const CurrentWeMediaBookSchema = z
  .object({
    ...common,
    documents: z.array(CatalogDocumentSchema).max(WEMEDIA_STAGE_MAX_COUNT),
    projectRevision: revision.optional()
  })
  .superRefine(validateWeMediaBookState);
export const WeMediaBookSchema = CurrentWeMediaBookSchema;
export type WeMediaBook = z.infer<typeof WeMediaBookSchema>;
export const CatalogIndexWeMediaBookSchema = z
  .strictObject({
    ...common,
    projectRevision: revision.optional(),
    documents: z
      .array(
        CatalogDocumentSchema.extend({
          content: z.literal(""),
          contentBytes: z.number().int().nonnegative().safe(),
          contentStamp: z
            .string()
            .max(256)
            .regex(/^(?:fs|manifest)-v1:/u)
        }).strict()
      )
      .max(WEMEDIA_STAGE_MAX_COUNT)
  })
  .superRefine(validateWeMediaBookState);
export const CurrentWeMediaBookProjectManifestObjectSchema = z.strictObject({
  ...common,
  kind: z.literal("deepwrite.book"),
  schemaVersion: z.literal(4),
  revision,
  writeReceipts: z
    .array(
      z.object({
        id: CatalogIdSchema,
        path: z.string().regex(/^receipts\/[a-z0-9_-]+\.md$/iu)
      })
    )
    .max(100_000)
    .optional(),
  documents: z
    .array(
      CatalogDocumentSchema.omit({ content: true })
        .extend({ path: CatalogProjectContentPathSchema })
        .strict()
    )
    .max(WEMEDIA_STAGE_MAX_COUNT)
});
export const CurrentWeMediaBookProjectManifestSchema =
  CurrentWeMediaBookProjectManifestObjectSchema.superRefine(
    validateWeMediaBookManifestFiles
  );
export type CurrentWeMediaBookProjectManifest = z.infer<
  typeof CurrentWeMediaBookProjectManifestSchema
>;
export const CreateWeMediaBookInputSchema = z.object({
  title: CatalogTitleSchema,
  genre: WeMediaBookGenreSchema,
  stages: WeMediaStagesSchema.optional(),
  linkedMaterialIdsByKind: LinkedMaterialIdsByKindInputSchema.optional(),
  linkedSkillIdsByKind: LinkedSkillIdsByKindInputSchema.optional(),
  linkedMaterialEntries: LinkedResourceEntriesByLibraryInputSchema.optional(),
  linkedSkillEntries: LinkedResourceEntriesByLibraryInputSchema.optional()
});
export type CreateWeMediaBookInput = z.infer<
  typeof CreateWeMediaBookInputSchema
>;
export const CreateWeMediaBookAtPathInputSchema = z.strictObject({
  parentDirectory: z.string().trim().min(1),
  input: CreateWeMediaBookInputSchema
});
export type CreateWeMediaBookAtPathInput = z.infer<
  typeof CreateWeMediaBookAtPathInputSchema
>;
const stageId = WeMediaStageIdSchema;
export const WeMediaStageMutationSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("create"),
    stageId: WeMediaCustomStageIdSchema.optional(),
    title,
    description,
    content: z.string().max(SHORT_WORKSPACE_FILE_MAX_CHARACTERS).optional()
  }),
  z.strictObject({ action: z.literal("update"), stageId, title, description }),
  z
    .strictObject({
      action: z.literal("toggle"),
      stageId,
      enabled: z.boolean()
    })
    .refine(
      (m) => m.stageId !== "body" || m.enabled,
      "The body stage must remain enabled."
    ),
  z.strictObject({
    action: z.literal("move"),
    stageId,
    direction: z.enum(["up", "down"])
  }),
  z.strictObject({
    action: z.literal("reorder"),
    stageId,
    anchorId: stageId,
    position: z.enum(["before", "after"])
  }),
  z.strictObject({
    action: z.literal("delete"),
    stageId: WeMediaCustomStageIdSchema
  })
]);
export type WeMediaStageMutation = z.infer<typeof WeMediaStageMutationSchema>;
export const MutateWeMediaStagesInputSchema = z.strictObject({
  bookId: CatalogIdSchema,
  baseProjectRevision: revision.optional(),
  force: z.boolean().optional(),
  mutation: WeMediaStageMutationSchema
});
export type MutateWeMediaStagesInput = z.infer<
  typeof MutateWeMediaStagesInputSchema
>;
