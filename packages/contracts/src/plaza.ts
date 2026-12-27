import { z } from "zod";
import { DwPresetImportedSchema } from "./dw-preset-commands";
import {
  DW_PRESET_LIMITS,
  DwPresetIdSchema,
  DwPresetSchema
} from "./dw-preset";
import {
  MANUAL_REVISION_MAX_RECORDS_PER_BOOK,
  MANUAL_REVISION_WORKSPACES,
  PublicManualRevisionRecordSchema
} from "./manual-revisions";
import {
  MarketplaceStatusSchema,
  type MarketplaceLikeResult
} from "./marketplace";

/**
 * Presets, distilled revision experience and writing samples share one plaza API. Login and
 * sessions belong to the skill marketplace (`marketplace` API).
 */
export const PLAZA_IPC_CHANNEL = "deepwrite:plaza" as const;
export const PLAZA_TITLE_MAX_LENGTH = DW_PRESET_LIMITS.nameCharacters;
export const PLAZA_OVERVIEW_MAX_LENGTH = 2_000;
/** What an agent reads of one book's experience at a time. */
export const PLAZA_EXPERIENCE_MAX_CHARACTERS = 50_000;
/** Size of an experience's records as compact JSON. */
export const PLAZA_RECORDS_MAX_BYTES = 1024 * 1024;
export const PLAZA_WRITING_MAX_CHARACTERS = 20_000;
export const PLAZA_CUSTOM_MODEL_MAX_LENGTH = 80;
export const PLAZA_CUSTOM_LEVEL_MAX_LENGTH = 20;

const PlazaContentTypeSchema = z.enum([
  "dw_preset",
  "experience",
  "writing_sample"
]);
export type PlazaContentType = z.infer<typeof PlazaContentTypeSchema>;
const PlazaWorkspaceTypeSchema = z.enum(MANUAL_REVISION_WORKSPACES);
export type PlazaWorkspaceType = z.infer<typeof PlazaWorkspaceTypeSchema>;
/** The three scores readers give a writing sample; also its extra sorts. */
export const PLAZA_WRITING_METRICS = [
  "ai_flavor",
  "fluency",
  "appeal"
] as const;
const PlazaWritingMetricSchema = z.enum(PLAZA_WRITING_METRICS);
export type PlazaWritingMetric = z.infer<typeof PlazaWritingMetricSchema>;
const PlazaSortSchema = z.enum([
  "latest",
  "popular",
  "downloads",
  "likes",
  ...PLAZA_WRITING_METRICS
]);
export type PlazaSort = z.infer<typeof PlazaSortSchema>;

const id = z.string().trim().min(1).max(512);
const timestamp = z.string().datetime();
const count = z.number().int().nonnegative();
const target = { contentType: PlazaContentTypeSchema, id };

/** Counts code points, as the server does. */
export function plazaCharacterCount(text: string): number {
  return [...text].length;
}

const score = z.number().int().min(0).max(100);
export const PlazaWritingModelSchema = z.strictObject({
  /** Empty while an administrator has not assigned a typed-in name. */
  modelId: z.string(),
  provider: z.string(),
  model: z.string().min(1),
  thinkingLevel: z.string()
});
export type PlazaWritingModel = z.infer<typeof PlazaWritingModelSchema>;
export const PlazaRatingsSchema = z.strictObject({
  count,
  aiFlavor: score.nullable(),
  fluency: score.nullable(),
  appeal: score.nullable()
});
export type PlazaRatings = z.infer<typeof PlazaRatingsSchema>;
export const PlazaScoresSchema = z.strictObject({
  aiFlavor: score,
  fluency: score,
  appeal: score
});
export type PlazaScores = z.infer<typeof PlazaScoresSchema>;
const writingFields = {
  writing: PlazaWritingModelSchema,
  ratings: PlazaRatingsSchema,
  myRating: PlazaScoresSchema.nullable(),
  /** Approved once: only the title and overview can still change. */
  contentLocked: z.boolean()
};
const contentSummary = {
  preset: { personaName: z.string(), groupCount: count, modeCount: count },
  experience: { characterCount: count, recordCount: count },
  writing: { characterCount: count, excerpt: z.string() }
};

const summaryBase = z.strictObject({
  id,
  title: z.string().trim().min(1).max(256),
  overview: z.string(),
  version: z.number().int().positive(),
  status: MarketplaceStatusSchema,
  enabled: z.boolean(),
  downloadCount: count,
  likeCount: count,
  likedByMe: z.boolean(),
  ownerUserId: z.string().optional(),
  ownerName: z.string(),
  purgeAt: timestamp.optional(),
  updatedAt: timestamp
});
const presetSummary = summaryBase.extend({
  contentType: z.literal("dw_preset"),
  ...contentSummary.preset
});
const experienceSummary = summaryBase.extend({
  contentType: z.literal("experience"),
  workspaceType: PlazaWorkspaceTypeSchema,
  ...contentSummary.experience
});
const writingSummary = summaryBase.extend({
  contentType: z.literal("writing_sample"),
  ...contentSummary.writing,
  ...writingFields
});
export const PlazaSummarySchema = z.discriminatedUnion("contentType", [
  presetSummary,
  experienceSummary,
  writingSummary
]);
export type PlazaSummary = z.infer<typeof PlazaSummarySchema>;

const experienceRecords = z
  .array(PublicManualRevisionRecordSchema)
  .max(MANUAL_REVISION_MAX_RECORDS_PER_BOOK)
  .refine(
    (records) =>
      new Set(records.map((record) => record.id)).size === records.length,
    "Duplicate record id."
  );
export const PlazaDetailSchema = z.discriminatedUnion("contentType", [
  presetSummary.extend({ preset: DwPresetSchema }),
  experienceSummary.extend({
    content: z.string(),
    records: experienceRecords
  }),
  writingSummary.extend({ body: z.string() })
]);
export type PlazaDetail = z.infer<typeof PlazaDetailSchema>;
export type PlazaExperienceDetail = Extract<
  PlazaDetail,
  { contentType: "experience" }
>;
export type PlazaWritingSummary = Extract<
  PlazaSummary,
  { contentType: "writing_sample" }
>;
export type PlazaWritingDetail = Extract<
  PlazaDetail,
  { contentType: "writing_sample" }
>;

export const PlazaPageSchema = z.strictObject({
  items: z.array(PlazaSummarySchema).max(200),
  page: z.number().int().min(1),
  total: count,
  totalPages: count
});
export type PlazaPage = z.infer<typeof PlazaPageSchema>;

const paging = {
  page: z.number().int().min(1).max(1_000_000).optional(),
  pageSize: z.number().int().min(1).max(200).optional()
};
export const PlazaListInputSchema = z.strictObject({
  contentType: PlazaContentTypeSchema,
  /** The signed-in author's own items, whatever their review status. */
  mine: z.boolean().optional(),
  query: z.string().trim().max(256).optional(),
  workspaceType: PlazaWorkspaceTypeSchema.optional(),
  /** Writing samples only. */
  modelId: id.optional(),
  sort: PlazaSortSchema.optional(),
  ...paging
});
export type PlazaListInput = z.infer<typeof PlazaListInputSchema>;

const PlazaTargetSchema = z.strictObject(target);
export type PlazaTarget = z.infer<typeof PlazaTargetSchema>;
const PlazaDetailInputSchema = PlazaTargetSchema.extend({
  mine: z.boolean().optional()
});
export type PlazaDetailInput = z.infer<typeof PlazaDetailInputSchema>;

const publicationBase = z.strictObject({
  title: z.string().trim().min(1).max(PLAZA_TITLE_MAX_LENGTH),
  overview: z.string().trim().max(PLAZA_OVERVIEW_MAX_LENGTH)
});
const PlazaWritingContentSchema = z
  .strictObject({
    body: z
      .string()
      .refine(
        (text) =>
          text.trim() !== "" &&
          plazaCharacterCount(text) <= PLAZA_WRITING_MAX_CHARACTERS,
        `正文需为 1 到 ${PLAZA_WRITING_MAX_CHARACTERS} 字。`
      ),
    modelId: id.optional(),
    /** Typed in by the author when the list has no such model. */
    customModel: z
      .string()
      .trim()
      .min(1)
      .max(PLAZA_CUSTOM_MODEL_MAX_LENGTH)
      .optional(),
    /** One of the model's levels, or `default`. */
    thinkingLevel: z.string().trim().min(1).max(64).optional()
  })
  .refine(
    ({ modelId, customModel }) => !modelId !== !customModel,
    "请选择模型，或填写模型名称。"
  );
export type PlazaWritingContent = z.infer<typeof PlazaWritingContentSchema>;
const writingPublication = publicationBase.extend({
  contentType: z.literal("writing_sample"),
  sample: PlazaWritingContentSchema
});
/** The Renderer names a local preset; Main reads it and drops its samples. */
const presetPublication = publicationBase.extend({
  contentType: z.literal("dw_preset"),
  presetId: DwPresetIdSchema
});
const experiencePublication = publicationBase.extend({
  contentType: z.literal("experience"),
  workspaceType: PlazaWorkspaceTypeSchema,
  content: z
    .string()
    .refine(
      (text) =>
        text.trim() !== "" &&
        plazaCharacterCount(text) <= PLAZA_EXPERIENCE_MAX_CHARACTERS,
      `经验需为 1 到 ${PLAZA_EXPERIENCE_MAX_CHARACTERS} 字。`
    ),
  records: experienceRecords.optional()
});
export const PlazaPublicationSchema = z.discriminatedUnion("contentType", [
  presetPublication,
  experiencePublication,
  writingPublication
]);
export type PlazaPublication = z.infer<typeof PlazaPublicationSchema>;

export const PlazaUpdateInputSchema = z.strictObject({
  id,
  /** The version the author edited; the server refuses a stale one. */
  version: z.number().int().positive(),
  publication: z.discriminatedUnion("contentType", [
    presetPublication,
    experiencePublication,
    /** Leave `sample` out once the content is locked. */
    writingPublication.partial({ sample: true })
  ])
});
export type PlazaUpdateInput = z.infer<typeof PlazaUpdateInputSchema>;

const PlazaSetEnabledInputSchema = PlazaTargetSchema.extend({
  enabled: z.boolean()
});
export type PlazaSetEnabledInput = z.infer<typeof PlazaSetEnabledInputSchema>;
const PlazaLikeInputSchema = PlazaTargetSchema.extend({ liked: z.boolean() });
export type PlazaLikeInput = z.infer<typeof PlazaLikeInputSchema>;
const PlazaRateInputSchema = PlazaScoresSchema.extend({ id });
export type PlazaRateInput = z.infer<typeof PlazaRateInputSchema>;
export const PlazaRateResultSchema = z.strictObject({
  ratings: PlazaRatingsSchema,
  myRating: PlazaScoresSchema
});
export type PlazaRateResult = z.infer<typeof PlazaRateResultSchema>;

const PlazaModelOptionSchema = z.strictObject({
  id,
  name: z.string().min(1),
  thinkingLevels: z.array(z.string().min(1))
});
export const PlazaModelProviderSchema = z.strictObject({
  id,
  name: z.string().min(1),
  models: z.array(PlazaModelOptionSchema)
});
export type PlazaModelProvider = z.infer<typeof PlazaModelProviderSchema>;

const PlazaRankingInputSchema = z.strictObject({
  /** Gives every thinking level of a model its own row. */
  byLevel: z.boolean().optional(),
  sort: PlazaWritingMetricSchema.optional(),
  ...paging
});
export type PlazaRankingInput = z.infer<typeof PlazaRankingInputSchema>;
export const PlazaRankingRowSchema = z.strictObject({
  modelId: id,
  provider: z.string(),
  model: z.string().min(1),
  thinkingLevel: z.string(),
  itemCount: count,
  ratingCount: count,
  aiFlavor: score.nullable(),
  fluency: score.nullable(),
  appeal: score.nullable(),
  /** False until the model has enough ratings to be compared. */
  ranked: z.boolean()
});
export type PlazaRankingRow = z.infer<typeof PlazaRankingRowSchema>;
export const PlazaRankingPageSchema = PlazaPageSchema.extend({
  items: z.array(PlazaRankingRowSchema).max(200)
});
export type PlazaRankingPage = z.infer<typeof PlazaRankingPageSchema>;

/** One list of everything the signed-in author published in any plaza. */
export const PLAZA_MY_PUBLICATION_TYPES = [
  "skills",
  "agent-teams",
  "dw-presets",
  "experiences",
  "writing-samples"
] as const;
const PlazaMyPublicationTypeSchema = z.enum(PLAZA_MY_PUBLICATION_TYPES);
export type PlazaMyPublicationType = z.infer<
  typeof PlazaMyPublicationTypeSchema
>;
const PlazaMyPublicationsInputSchema = z.strictObject({
  type: PlazaMyPublicationTypeSchema.optional(),
  query: z.string().trim().max(256).optional(),
  status: MarketplaceStatusSchema.optional(),
  ...paging
});
export type PlazaMyPublicationsInput = z.infer<
  typeof PlazaMyPublicationsInputSchema
>;
const myPublicationBase = summaryBase
  .omit({ likedByMe: true, ownerUserId: true, ownerName: true })
  .extend({
    /** Empty for kinds that belong to no writing type. */
    workspaceType: z.string(),
    createdAt: timestamp
  });
const skillEntries = z.strictObject({ entryCount: count });
export const PlazaMyPublicationSchema = z.discriminatedUnion("kind", [
  myPublicationBase.extend({
    kind: z.enum(["skill_library", "skill_group", "skill"]),
    summary: skillEntries
  }),
  myPublicationBase.extend({
    kind: z.literal("agent_team"),
    summary: z.strictObject({ memberCount: count })
  }),
  myPublicationBase.extend({
    kind: z.literal("dw_preset"),
    summary: z.strictObject(contentSummary.preset)
  }),
  myPublicationBase.extend({
    kind: z.literal("experience"),
    summary: z.strictObject(contentSummary.experience)
  }),
  myPublicationBase.extend({
    kind: z.literal("writing_sample"),
    summary: z.strictObject(contentSummary.writing),
    ...writingFields
  })
]);
export type PlazaMyPublication = z.infer<typeof PlazaMyPublicationSchema>;
export const PlazaMyPublicationsPageSchema = PlazaPageSchema.extend({
  items: z.array(PlazaMyPublicationSchema).max(200)
});
export type PlazaMyPublicationsPage = z.infer<
  typeof PlazaMyPublicationsPageSchema
>;

const PlazaInstallInputSchema = z.strictObject({ id });
export type PlazaInstallInput = z.infer<typeof PlazaInstallInputSchema>;

export const PlazaInstalledPresetSchema = DwPresetImportedSchema.extend({
  alreadyInstalled: z.boolean()
});
export type PlazaInstalledPreset = z.infer<typeof PlazaInstalledPresetSchema>;
export const PlazaInstallResultSchema = PlazaInstalledPresetSchema.extend({
  downloadCounted: z.boolean()
});
export type PlazaInstallResult = z.infer<typeof PlazaInstallResultSchema>;

const operation = <Name extends string, Input extends z.ZodType>(
  name: Name,
  input: Input
) => z.strictObject({ operation: z.literal(name), input });

export const PlazaIpcRequestSchema = z.discriminatedUnion("operation", [
  operation("list", PlazaListInputSchema),
  operation("detail", PlazaDetailInputSchema),
  operation("publish", PlazaPublicationSchema),
  operation("update", PlazaUpdateInputSchema),
  operation("setEnabled", PlazaSetEnabledInputSchema),
  operation("delete", PlazaTargetSchema),
  operation("like", PlazaLikeInputSchema),
  operation("rate", PlazaRateInputSchema),
  operation("writingModels", z.strictObject({})),
  operation("writingRanking", PlazaRankingInputSchema),
  operation("publications", PlazaMyPublicationsInputSchema),
  operation("installPreset", PlazaInstallInputSchema),
  operation("countDownload", PlazaTargetSchema)
]);
export type PlazaIpcRequest = z.infer<typeof PlazaIpcRequestSchema>;

export interface PlazaApi {
  list(input: PlazaListInput): Promise<PlazaPage>;
  detail(input: PlazaDetailInput): Promise<PlazaDetail>;
  publish(input: PlazaPublication): Promise<PlazaDetail>;
  update(input: PlazaUpdateInput): Promise<PlazaDetail>;
  setEnabled(input: PlazaSetEnabledInput): Promise<PlazaSummary>;
  delete(input: PlazaTarget): Promise<void>;
  like(input: PlazaLikeInput): Promise<MarketplaceLikeResult>;
  /** Scores someone else's writing sample; scoring again replaces it. */
  rate(input: PlazaRateInput): Promise<PlazaRateResult>;
  /** The models an author can currently choose, grouped by provider. */
  writingModels(): Promise<PlazaModelProvider[]>;
  writingRanking(input: PlazaRankingInput): Promise<PlazaRankingPage>;
  publications(
    input: PlazaMyPublicationsInput
  ): Promise<PlazaMyPublicationsPage>;
  /** Adds the published version as a local preset; repeating it adds nothing. */
  installPreset(input: PlazaInstallInput): Promise<PlazaInstallResult>;
  /** Resolves to false when the count could not be recorded. */
  countDownload(input: PlazaTarget): Promise<boolean>;
}

/**
 * Local id of an installed plaza preset. It carries the source on its own,
 * because older apps refuse presets with unknown fields.
 */
export function plazaPresetId(itemId: string, version: number): string {
  return `mkt_${itemId.replaceAll("-", "")}_v${version}`;
}
