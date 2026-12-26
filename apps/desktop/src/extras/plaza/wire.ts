import {
  PlazaDetailSchema,
  PlazaPageSchema,
  PlazaSummarySchema,
  type PlazaContentType,
  type PlazaDetail,
  type PlazaListInput,
  type PlazaPage,
  type PlazaSummary
} from "@deepwrite/contracts";
import {
  asRecord,
  MarketplaceClientError
} from "../../main/marketplace-response";

const SLUGS: Record<PlazaContentType, string> = {
  dw_preset: "dw-presets",
  experience: "experiences"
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

export function plazaListQuery(input: PlazaListInput): string {
  const query = new URLSearchParams({
    page: String(input.page ?? 1),
    page_size: String(input.pageSize ?? 20)
  });
  if (input.query) query.set("q", input.query);
  if (input.workspaceType) query.set("workspace_type", input.workspaceType);
  if (input.sort) query.set("sort", input.sort);
  return `?${query}`;
}

function summaryFields(raw: unknown): Record<string, unknown> {
  const value = asRecord(raw, "内容摘要");
  const summary = asRecord(value.summary, "内容摘要");
  return {
    contentType: value.content_type,
    id: value.id,
    title: value.title,
    overview: value.overview,
    version: value.version,
    status: value.status,
    enabled: value.enabled,
    downloadCount: value.download_count,
    likeCount: value.like_count,
    likedByMe: value.liked_by_me,
    ownerName: value.owner_name || value.owner_username || "",
    ...(value.purge_at ? { purgeAt: value.purge_at } : {}),
    updatedAt: value.updated_at,
    ...(value.content_type === "experience"
      ? {
          workspaceType: value.workspace_type,
          characterCount: summary.character_count
        }
      : {
          personaName: summary.persona_name,
          groupCount: summary.group_count,
          modeCount: summary.mode_count
        })
  };
}

export function parsePlazaSummary(raw: unknown): PlazaSummary {
  return PlazaSummarySchema.parse(summaryFields(raw));
}

/** One item a newer server describes differently must not empty the page. */
export function parsePlazaPage(raw: unknown): PlazaPage {
  const value = asRecord(raw, "分页列表");
  if (!Array.isArray(value.items))
    throw new MarketplaceClientError(
      "marketplace.invalid_response",
      "广场返回了无效的列表。"
    );
  return PlazaPageSchema.parse({
    items: value.items.flatMap((item) => {
      try {
        return [parsePlazaSummary(item)];
      } catch {
        return [];
      }
    }),
    page: value.page,
    total: value.total,
    totalPages: value.total_pages
  });
}

export function parsePlazaDetail(raw: unknown): PlazaDetail {
  const value = asRecord(raw, "内容详情");
  const payload = asRecord(value.payload, "内容详情");
  const detail = PlazaDetailSchema.safeParse({
    ...summaryFields(value),
    ...(value.content_type === "experience"
      ? { content: payload.content }
      : { preset: payload.preset })
  });
  if (!detail.success)
    throw new MarketplaceClientError(
      "plaza.unsupported_content",
      "当前版本无法识别这份内容，请升级 DeepWrite 后再试。"
    );
  return detail.data;
}
