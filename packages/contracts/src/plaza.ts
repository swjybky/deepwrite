import { z } from "zod";
import { DwPresetImportedSchema } from "./dw-preset-commands";
import {
  DW_PRESET_LIMITS,
  DwPresetIdSchema,
  DwPresetSchema
} from "./dw-preset";
import { MANUAL_REVISION_WORKSPACES } from "./manual-revision-primitives";
import {
  MarketplaceStatusSchema,
  type MarketplaceLikeResult
} from "./marketplace";

/**
 * Presets and distilled revision experience share one plaza API. Login and
 * sessions belong to the skill marketplace (`marketplace` API).
 */
export const PLAZA_IPC_CHANNEL = "deepwrite:plaza" as const;
export const PLAZA_TITLE_MAX_LENGTH = DW_PRESET_LIMITS.nameCharacters;
export const PLAZA_OVERVIEW_MAX_LENGTH = 2_000;
/** What an agent reads of one book's experience at a time. */
export const PLAZA_EXPERIENCE_MAX_CHARACTERS = 50_000;

const PlazaContentTypeSchema = z.enum(["dw_preset", "experience"]);
export type PlazaContentType = z.infer<typeof PlazaContentTypeSchema>;
const PlazaWorkspaceTypeSchema = z.enum(MANUAL_REVISION_WORKSPACES);
export type PlazaWorkspaceType = z.infer<typeof PlazaWorkspaceTypeSchema>;
const PlazaSortSchema = z.enum(["latest", "popular", "downloads", "likes"]);
export type PlazaSort = z.infer<typeof PlazaSortSchema>;

const id = z.string().trim().min(1).max(512);
const timestamp = z.string().datetime();
const count = z.number().int().nonnegative();
const target = { contentType: PlazaContentTypeSchema, id };

/** Counts code points, as the server does. */
export function plazaCharacterCount(text: string): number {
  return [...text].length;
}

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
  ownerName: z.string(),
  purgeAt: timestamp.optional(),
  updatedAt: timestamp
});
const presetSummary = summaryBase.extend({
  contentType: z.literal("dw_preset"),
  personaName: z.string(),
  groupCount: count,
  modeCount: count
});
const experienceSummary = summaryBase.extend({
  contentType: z.literal("experience"),
  workspaceType: PlazaWorkspaceTypeSchema,
  characterCount: count
});
export const PlazaSummarySchema = z.discriminatedUnion("contentType", [
  presetSummary,
  experienceSummary
]);
export type PlazaSummary = z.infer<typeof PlazaSummarySchema>;

export const PlazaDetailSchema = z.discriminatedUnion("contentType", [
  presetSummary.extend({ preset: DwPresetSchema }),
  experienceSummary.extend({ content: z.string() })
]);
export type PlazaDetail = z.infer<typeof PlazaDetailSchema>;
export type PlazaExperienceDetail = Extract<
  PlazaDetail,
  { contentType: "experience" }
>;

export const PlazaPageSchema = z.strictObject({
  items: z.array(PlazaSummarySchema).max(200),
  page: z.number().int().min(1),
  total: count,
  totalPages: count
});
export type PlazaPage = z.infer<typeof PlazaPageSchema>;

export const PlazaListInputSchema = z.strictObject({
  contentType: PlazaContentTypeSchema,
  /** The signed-in author's own items, whatever their review status. */
  mine: z.boolean().optional(),
  query: z.string().trim().max(256).optional(),
  workspaceType: PlazaWorkspaceTypeSchema.optional(),
  sort: PlazaSortSchema.optional(),
  page: z.number().int().min(1).max(1_000_000).optional(),
  pageSize: z.number().int().min(1).max(200).optional()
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
export const PlazaPublicationSchema = z.discriminatedUnion("contentType", [
  /** The Renderer names a local preset; Main reads it and drops its samples. */
  publicationBase.extend({
    contentType: z.literal("dw_preset"),
    presetId: DwPresetIdSchema
  }),
  publicationBase.extend({
    contentType: z.literal("experience"),
    workspaceType: PlazaWorkspaceTypeSchema,
    content: z
      .string()
      .refine(
        (text) =>
          text.trim() !== "" &&
          plazaCharacterCount(text) <= PLAZA_EXPERIENCE_MAX_CHARACTERS,
        `经验需为 1 到 ${PLAZA_EXPERIENCE_MAX_CHARACTERS} 字。`
      )
  })
]);
export type PlazaPublication = z.infer<typeof PlazaPublicationSchema>;

export const PlazaUpdateInputSchema = z.strictObject({
  id,
  /** The version the author edited; the server refuses a stale one. */
  version: z.number().int().positive(),
  publication: PlazaPublicationSchema
});
export type PlazaUpdateInput = z.infer<typeof PlazaUpdateInputSchema>;

const PlazaSetEnabledInputSchema = PlazaTargetSchema.extend({
  enabled: z.boolean()
});
export type PlazaSetEnabledInput = z.infer<typeof PlazaSetEnabledInputSchema>;
const PlazaLikeInputSchema = PlazaTargetSchema.extend({ liked: z.boolean() });
export type PlazaLikeInput = z.infer<typeof PlazaLikeInputSchema>;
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
