import { z } from "zod";
import { EnvelopeBaseSchema } from "./envelope";

export const SiteModelExecutionModeSchema = z.enum(["http", "official_agent"]);

const SiteToolServiceSchema = z.enum(["asr", "tts", "web"]);
export type SiteToolService = z.infer<typeof SiteToolServiceSchema>;
const SiteToolMeterSchema = z.enum(["asr", "tts", "search", "fetch"]);
export type SiteToolMeter = z.infer<typeof SiteToolMeterSchema>;
const SiteToolIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/u);

export const SiteToolCatalogSchema = z.object({
  version: SiteToolIdSchema,
  currency: z.literal("CNY"),
  tools: z
    .array(
      z.object({
        id: SiteToolMeterSchema,
        provider: z.literal("deepseek"),
        unit: z.enum(["second", "character", "call"]),
        per: z.number().int().positive(),
        priceMicros: z.number().int().positive().max(1_000_000_000_000),
        available: z.boolean()
      })
    )
    .length(4)
    .refine(
      (items) =>
        new Set(items.map((item) => item.id)).size === 4 &&
        items.every(({ id, unit, per }) => {
          if (id === "asr") return unit === "second" && per === 3600;
          if (id === "tts") return unit === "character" && per === 10000;
          return unit === "call" && per === 1000;
        })
    )
});
export type SiteToolCatalog = z.infer<typeof SiteToolCatalogSchema>;

export const SiteToolUsageSchema = z.object({
  items: z
    .array(
      z.object({
        requestId: SiteToolIdSchema,
        groupId: SiteToolIdSchema.optional(),
        groupTotal: z
          .object({
            segments: z.number().int().positive(),
            quantity: z.number().int().nonnegative(),
            costMicros: z.number().int().nonnegative()
          })
          .optional(),
        meter: SiteToolMeterSchema,
        quantity: z.number().int().nonnegative(),
        costMicros: z.number().int().nonnegative(),
        createdAt: z.string().datetime({ offset: true }),
        status: z.enum(["succeeded", "failed", "cancelled"]),
        reason: z
          .string()
          .regex(/^[a-z_]{1,64}$/u)
          .optional()
      })
    )
    .max(100)
});
export type SiteToolUsage = z.infer<typeof SiteToolUsageSchema>;

export const SiteOfficialQuotaSchema = z.object({
  allowedTools: z.array(SiteToolServiceSchema).optional(),
  queriedAt: z.string().datetime(),
  remaining: z.number().nonnegative().nullable(),
  used: z.number().nonnegative(),
  total: z.number().nonnegative().nullable(),
  unlimited: z.boolean(),
  targetRevision: z.string().uuid().optional()
});
export type SiteOfficialQuota = z.infer<typeof SiteOfficialQuotaSchema>;

const ModelsSaveSiteOfficialTokenCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("models.saveSiteOfficialToken"),
    payload: z.object({
      apiKey: z.string().trim().min(1).max(16_000)
    })
  });

const ModelsClearSiteOfficialTokenCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("models.clearSiteOfficialToken"),
    payload: z.object({})
  });

const ModelsRefreshSiteOfficialCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("models.refreshSiteOfficial"),
    payload: z.object({})
  });

const ModelsQuerySiteOfficialQuotaCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("models.querySiteOfficialQuota"),
    payload: z.object({})
  });

const ModelsSetSiteOfficialModelEnabledCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("models.setSiteOfficialModelEnabled"),
    payload: z.object({
      modelId: z.string().trim().min(1).max(120),
      enabled: z.boolean()
    })
  });

const SiteOfficialQuotaMergeInputSchema = z.object({
  sourceKey: z.string().trim().min(1).max(1_024),
  targetRevision: z.string().uuid()
});
export type SiteOfficialQuotaMergeInput = z.infer<
  typeof SiteOfficialQuotaMergeInputSchema
>;

export const SiteOfficialQuotaMergeResultSchema = z.object({
  transferred: z.string().regex(/^\d+(?:\.\d+)?$/),
  sourceRevoked: z.literal(true),
  quota: SiteOfficialQuotaSchema
});
export type SiteOfficialQuotaMergeResult = z.infer<
  typeof SiteOfficialQuotaMergeResultSchema
>;

const ModelsMergeSiteOfficialQuotaCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("models.mergeSiteOfficialQuota"),
    payload: SiteOfficialQuotaMergeInputSchema
  });

export const SiteOfficialModelCommandSchemas = [
  ModelsSaveSiteOfficialTokenCommandEnvelopeSchema,
  ModelsClearSiteOfficialTokenCommandEnvelopeSchema,
  ModelsRefreshSiteOfficialCommandEnvelopeSchema,
  ModelsQuerySiteOfficialQuotaCommandEnvelopeSchema,
  EnvelopeBaseSchema.extend({
    type: z.literal("models.querySiteTools"),
    payload: z.object({}).strict()
  }),
  EnvelopeBaseSchema.extend({
    type: z.literal("models.querySiteToolUsage"),
    payload: z.object({}).strict()
  }),
  ModelsSetSiteOfficialModelEnabledCommandEnvelopeSchema,
  ModelsMergeSiteOfficialQuotaCommandEnvelopeSchema
] as const;

// HTTP contract shared with POST /v1/key/quota/merge. Keep decimal strings
// intact at the boundary; numeric conversion is only for the existing UI.
const YuanDecimalSchema = z.string().regex(/^\d+(?:\.\d+)?$/);
export const SiteOfficialQuotaMergeResponseSchema = z.object({
  object: z.literal("api_key_quota_merge"),
  currency: z.literal("CNY"),
  transferred: YuanDecimalSchema,
  source_revoked: z.literal(true),
  quota: z.object({
    object: z.literal("api_key_quota"),
    currency: z.literal("CNY"),
    queried_at: z.string().datetime({ offset: true }),
    status: z.enum(["active", "exhausted"]),
    unlimited: z.literal(false),
    total: YuanDecimalSchema,
    used: YuanDecimalSchema,
    remaining: YuanDecimalSchema,
    expires_at: z.string().datetime({ offset: true }).optional()
  })
});
