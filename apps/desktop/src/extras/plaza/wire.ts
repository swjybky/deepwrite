import {
  PlazaDetailSchema,
  PlazaModelProviderSchema,
  PlazaMyPublicationSchema,
  PlazaMyPublicationsPageSchema,
  PlazaPageSchema,
  PlazaRankingPageSchema,
  PlazaRankingRowSchema,
  PlazaRateResultSchema,
  PlazaSummarySchema,
  type PlazaContentType,
  type PlazaDetail,
  type PlazaListInput,
  type PlazaModelProvider,
  type PlazaMyPublication,
  type PlazaMyPublicationsInput,
  type PlazaMyPublicationsPage,
  type PlazaPage,
  type PlazaRankingInput,
  type PlazaRankingPage,
  type PlazaRankingRow,
  type PlazaRateResult,
  type PlazaSummary,
  type PlazaWritingContent,
  type PublicManualRevisionRecord
} from "@deepwrite/contracts";
import {
  asRecord,
  MarketplaceClientError
} from "../../main/marketplace-response";

const SLUGS: Record<PlazaContentType, string> = {
  dw_preset: "dw-presets",
  experience: "experiences",
  writing_sample: "writing-samples"
};

export function plazaPath(
  contentType: PlazaContentType,
  options: { mine?: boolean | undefined; id?: string; action?: string } = {}
): string {
  return [
    options.mine ? "/market/v1/me/plaza" : "/market/v1/plaza",
    SLUGS[contentType],
    ...(options.id ? [encodeURIComponent(options.id)] : []),
    ...(options.action ? [options.action] : [])
  ].join("/");
}

function queryString(
  paging: { page?: number | undefined; pageSize?: number | undefined },
  filters: Record<string, string | boolean | undefined>
): string {
  const query = new URLSearchParams({
    page: String(paging.page ?? 1),
    page_size: String(paging.pageSize ?? 20)
  });
  for (const [name, value] of Object.entries(filters))
    if (value) query.set(name, String(value));
  return `?${query}`;
}

export const plazaListQuery = (input: PlazaListInput): string =>
  queryString(input, {
    q: input.query,
    workspace_type: input.workspaceType,
    model_id: input.modelId,
    sort: input.sort
  });
export const publicationsQuery = (input: PlazaMyPublicationsInput): string =>
  queryString(input, {
    type: input.type,
    q: input.query,
    status: input.status
  });
export const rankingQuery = (input: PlazaRankingInput): string =>
  queryString(input, {
    by_level: input.byLevel ? "true" : "false",
    sort: input.sort
  });

const scores = (value: Record<string, unknown>) => ({
  aiFlavor: value.ai_flavor,
  fluency: value.fluency,
  appeal: value.appeal
});

function ratingFields(value: Record<string, unknown>) {
  const ratings = asRecord(value.ratings, "评分");
  return {
    ratings: { count: ratings.count, ...scores(ratings) },
    myRating: value.my_rating ? scores(asRecord(value.my_rating, "评分")) : null
  };
}

/** Fields only a writing sample has. */
function writingFields(
  value: Record<string, unknown>
): Record<string, unknown> {
  const writing = asRecord(value.writing, "模型信息");
  return {
    writing: {
      modelId: writing.model_id,
      provider: writing.provider,
      model: writing.model,
      thinkingLevel: writing.thinking_level
    },
    ...ratingFields(value),
    contentLocked: value.content_locked
  };
}

const contentSummary: Record<
  PlazaContentType,
  (summary: Record<string, unknown>) => Record<string, unknown>
> = {
  dw_preset: (summary) => ({
    personaName: summary.persona_name,
    groupCount: summary.group_count,
    modeCount: summary.mode_count
  }),
  experience: (summary) => ({
    characterCount: summary.character_count,
    // Servers that predate published records do not count them.
    recordCount: summary.record_count ?? 0
  }),
  writing_sample: (summary) => ({
    characterCount: summary.character_count,
    excerpt: summary.excerpt
  })
};
const isContentType = (value: unknown): value is PlazaContentType =>
  typeof value === "string" && Object.hasOwn(contentSummary, value);

function commonFields(value: Record<string, unknown>) {
  return {
    id: value.id,
    title: value.title,
    overview: value.overview,
    version: value.version,
    status: value.status,
    enabled: value.enabled,
    downloadCount: value.download_count,
    likeCount: value.like_count,
    ...(value.purge_at ? { purgeAt: value.purge_at } : {}),
    updatedAt: value.updated_at
  };
}

const unsupported = () =>
  new MarketplaceClientError(
    "plaza.unsupported_content",
    "当前版本无法识别这份内容，请升级 DeepWrite 后再试。"
  );

function summaryFields(raw: unknown): Record<string, unknown> {
  const value = asRecord(raw, "内容摘要");
  const contentType = value.content_type;
  if (!isContentType(contentType)) throw unsupported();
  return {
    contentType,
    ...commonFields(value),
    likedByMe: value.liked_by_me,
    ...(value.owner_user_id ? { ownerUserId: value.owner_user_id } : {}),
    ownerName: value.owner_name || value.owner_username || "",
    ...contentSummary[contentType](asRecord(value.summary, "内容摘要")),
    ...(contentType === "experience"
      ? { workspaceType: value.workspace_type }
      : {}),
    ...(contentType === "writing_sample" ? writingFields(value) : {})
  };
}

export function parsePlazaSummary(raw: unknown): PlazaSummary {
  return PlazaSummarySchema.parse(summaryFields(raw));
}

/** One item a newer server describes differently must not empty the list. */
function readable<Item>(raw: unknown, parse: (item: unknown) => Item): Item[] {
  if (!Array.isArray(raw))
    throw new MarketplaceClientError(
      "marketplace.invalid_response",
      "广场返回了无效的列表。"
    );
  return raw.flatMap((item) => {
    try {
      return [parse(item)];
    } catch {
      return [];
    }
  });
}

function page<Item>(raw: unknown, parse: (item: unknown) => Item) {
  const value = asRecord(raw, "分页列表");
  return {
    items: readable(value.items, parse),
    page: value.page,
    total: value.total,
    totalPages: value.total_pages
  };
}

export const parsePlazaPage = (raw: unknown): PlazaPage =>
  PlazaPageSchema.parse(page(raw, parsePlazaSummary));

function parseMyPublication(raw: unknown): PlazaMyPublication {
  const value = asRecord(raw, "内容摘要");
  const summary = asRecord(value.summary, "内容摘要");
  const { kind } = value;
  return PlazaMyPublicationSchema.parse({
    kind,
    ...commonFields(value),
    workspaceType: value.workspace_type ?? "",
    createdAt: value.created_at,
    summary: isContentType(kind)
      ? contentSummary[kind](summary)
      : kind === "agent_team"
        ? { memberCount: summary.member_count }
        : { entryCount: summary.entry_count },
    ...(kind === "writing_sample" ? writingFields(value) : {})
  });
}
export const parseMyPublications = (raw: unknown): PlazaMyPublicationsPage =>
  PlazaMyPublicationsPageSchema.parse(page(raw, parseMyPublication));

function parseRankingRow(raw: unknown): PlazaRankingRow {
  const value = asRecord(raw, "模型对比");
  return PlazaRankingRowSchema.parse({
    modelId: value.model_id,
    provider: value.provider,
    model: value.model,
    thinkingLevel: value.thinking_level,
    itemCount: value.item_count,
    ratingCount: value.rating_count,
    ...scores(value),
    ranked: value.ranked
  });
}
export const parseRanking = (raw: unknown): PlazaRankingPage =>
  PlazaRankingPageSchema.parse(page(raw, parseRankingRow));

export function parseModelProviders(raw: unknown): PlazaModelProvider[] {
  return readable(asRecord(raw, "模型名单").providers, (item) => {
    const provider = asRecord(item, "提供商");
    return PlazaModelProviderSchema.parse({
      id: provider.id,
      name: provider.name,
      models: readable(provider.models, (option) => {
        const model = asRecord(option, "模型");
        return PlazaModelProviderSchema.shape.models.element.parse({
          id: model.id,
          name: model.name,
          thinkingLevels: model.thinking_levels
        });
      })
    });
  });
}

export const parseRateResult = (raw: unknown): PlazaRateResult =>
  PlazaRateResultSchema.parse(ratingFields(asRecord(raw, "评分")));

function records(raw: unknown): unknown {
  // Content published before records could travel with it.
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return raw;
  return raw.map((item) => {
    const record = asRecord(item, "手搓记录");
    return {
      id: record.id,
      title: record.title,
      overallNote: record.overall_note,
      savedAt: record.saved_at,
      changes: Array.isArray(record.changes)
        ? record.changes.map((entry) => {
            const change = asRecord(entry, "改动");
            return {
              id: change.id,
              kind: change.kind,
              before: change.before,
              after: change.after,
              beforeStart: change.before_start,
              afterStart: change.after_start,
              contextBefore: change.context_before,
              contextAfter: change.context_after,
              reason: change.reason,
              possibleNoise: change.possible_noise
            };
          })
        : record.changes
    };
  });
}

export const recordsToWire = (items: readonly PublicManualRevisionRecord[]) =>
  items.map((record) => ({
    id: record.id,
    title: record.title,
    overall_note: record.overallNote,
    saved_at: record.savedAt,
    changes: record.changes.map((change) => ({
      id: change.id,
      kind: change.kind,
      before: change.before,
      after: change.after,
      before_start: change.beforeStart,
      after_start: change.afterStart,
      context_before: change.contextBefore,
      context_after: change.contextAfter,
      reason: change.reason,
      possible_noise: change.possibleNoise
    }))
  }));

export const writingToWire = (sample: PlazaWritingContent) => ({
  body: sample.body,
  ...(sample.modelId
    ? { model_id: sample.modelId }
    : { custom_model: sample.customModel }),
  ...(sample.thinkingLevel ? { thinking_level: sample.thinkingLevel } : {})
});

export function parsePlazaDetail(raw: unknown): PlazaDetail {
  const value = asRecord(raw, "内容详情");
  const payload = asRecord(value.payload, "内容详情");
  const detail = PlazaDetailSchema.safeParse({
    ...summaryFields(value),
    ...(value.content_type === "dw_preset"
      ? { preset: payload.preset }
      : value.content_type === "experience"
        ? { content: payload.content, records: records(payload.records) }
        : { body: payload.body })
  });
  if (!detail.success) throw unsupported();
  return detail.data;
}
