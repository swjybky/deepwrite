import {
  DwPresetSchema,
  MarketplaceLikeResultSchema,
  PLAZA_RECORDS_MAX_BYTES,
  PLAZA_TITLE_MAX_LENGTH,
  PlazaInstallResultSchema,
  plazaPresetId,
  type MarketplaceLikeResult,
  type PlazaApi,
  type PlazaDetail,
  type PlazaDetailInput,
  type PlazaInstallInput,
  type PlazaInstallResult,
  type PlazaLikeInput,
  type PlazaListInput,
  type PlazaModelProvider,
  type PlazaMyPublicationsInput,
  type PlazaMyPublicationsPage,
  type PlazaPage,
  type PlazaPublication,
  type PlazaRankingInput,
  type PlazaRankingPage,
  type PlazaRateInput,
  type PlazaRateResult,
  type PlazaSetEnabledInput,
  type PlazaSummary,
  type PlazaTarget,
  type PlazaUpdateInput
} from "@deepwrite/contracts";
import type { MarketplaceRequestOptions } from "../../main/marketplace-request";
import {
  asRecord,
  MarketplaceClientError
} from "../../main/marketplace-response";
import type { PlazaPresetLibrary } from "./preset-library";
import {
  parseModelProviders,
  parseMyPublications,
  parsePlazaDetail,
  parsePlazaPage,
  parsePlazaSummary,
  parseRanking,
  parseRateResult,
  plazaListQuery,
  plazaPath,
  publicationsQuery,
  rankingQuery,
  recordsToWire,
  writingToWire
} from "./wire";

/** An experience can carry about a megabyte of records. */
const RECORDS_TIMEOUT_MS = 60_000;

/** The skill marketplace account client: its session signs every request. */
export interface PlazaRequester {
  request(
    method: string,
    path: string,
    options: MarketplaceRequestOptions
  ): Promise<unknown>;
}

const timeout = (contentType: PlazaTarget["contentType"]) =>
  contentType === "experience" ? { timeoutMs: RECORDS_TIMEOUT_MS } : {};

/** Inputs are parsed at the IPC boundary. */
export class PlazaClient implements PlazaApi {
  constructor(
    private readonly requester: PlazaRequester,
    private readonly presets: PlazaPresetLibrary
  ) {}

  async list(input: PlazaListInput): Promise<PlazaPage> {
    return parsePlazaPage(
      await this.requester.request(
        "GET",
        `${plazaPath(input.contentType, { mine: input.mine })}${plazaListQuery(input)}`,
        { authenticated: input.mine ? true : "optional" }
      )
    );
  }

  async detail({
    contentType,
    id,
    mine
  }: PlazaDetailInput): Promise<PlazaDetail> {
    return parsePlazaDetail(
      await this.requester.request(
        "GET",
        plazaPath(contentType, { mine, id }),
        {
          authenticated: mine ? true : "optional",
          ...timeout(contentType)
        }
      )
    );
  }

  async publish(publication: PlazaPublication): Promise<PlazaDetail> {
    return parsePlazaDetail(
      await this.requester.request("POST", plazaPath(publication.contentType), {
        authenticated: true,
        ...timeout(publication.contentType),
        body: { ...(await this.body(publication)), enabled: true }
      })
    );
  }

  async update({
    id,
    version,
    publication
  }: PlazaUpdateInput): Promise<PlazaDetail> {
    return parsePlazaDetail(
      await this.requester.request(
        "PUT",
        plazaPath(publication.contentType, { id }),
        {
          authenticated: true,
          ...timeout(publication.contentType),
          body: { ...(await this.body(publication)), version }
        }
      )
    );
  }

  async setEnabled({
    contentType,
    id,
    enabled
  }: PlazaSetEnabledInput): Promise<PlazaSummary> {
    return parsePlazaSummary(
      await this.requester.request(
        "PUT",
        plazaPath(contentType, { id, action: "enabled" }),
        { authenticated: true, body: { enabled } }
      )
    );
  }

  async delete({ contentType, id }: PlazaTarget): Promise<void> {
    await this.requester.request("DELETE", plazaPath(contentType, { id }), {
      authenticated: true
    });
  }

  async like({
    contentType,
    id,
    liked
  }: PlazaLikeInput): Promise<MarketplaceLikeResult> {
    const data = asRecord(
      await this.requester.request(
        liked ? "POST" : "DELETE",
        plazaPath(contentType, { id, action: "like" }),
        { authenticated: true }
      ),
      "点赞结果"
    );
    return MarketplaceLikeResultSchema.parse({
      liked: data.liked,
      likeCount: data.like_count
    });
  }

  async rate({ id, ...scores }: PlazaRateInput): Promise<PlazaRateResult> {
    return parseRateResult(
      await this.requester.request(
        "PUT",
        plazaPath("writing_sample", { id, action: "rating" }),
        {
          authenticated: true,
          body: {
            ai_flavor: scores.aiFlavor,
            fluency: scores.fluency,
            appeal: scores.appeal
          }
        }
      )
    );
  }

  async writingModels(): Promise<PlazaModelProvider[]> {
    return parseModelProviders(
      await this.requester.request("GET", "/market/v1/writing-models", {
        authenticated: "optional"
      })
    );
  }

  async writingRanking(input: PlazaRankingInput): Promise<PlazaRankingPage> {
    return parseRanking(
      await this.requester.request(
        "GET",
        `/market/v1/writing-models/ranking${rankingQuery(input)}`,
        { authenticated: "optional" }
      )
    );
  }

  async publications(
    input: PlazaMyPublicationsInput
  ): Promise<PlazaMyPublicationsPage> {
    return parseMyPublications(
      await this.requester.request(
        "GET",
        `/market/v1/me/publications${publicationsQuery(input)}`,
        { authenticated: true }
      )
    );
  }

  async installPreset({ id }: PlazaInstallInput): Promise<PlazaInstallResult> {
    const detail = await this.detail({ contentType: "dw_preset", id });
    if (detail.contentType !== "dw_preset")
      throw new MarketplaceClientError(
        "marketplace.invalid_response",
        "广场返回了其他类型的内容。"
      );
    const installed = await this.presets.install(
      DwPresetSchema.parse({
        ...detail.preset,
        id: plazaPresetId(detail.id, detail.version),
        name: detail.title.slice(0, PLAZA_TITLE_MAX_LENGTH).trim()
      })
    );
    return PlazaInstallResultSchema.parse({
      ...installed,
      downloadCounted:
        !installed.alreadyInstalled &&
        (await this.countDownload({ contentType: "dw_preset", id }))
    });
  }

  async countDownload({ contentType, id }: PlazaTarget): Promise<boolean> {
    try {
      await this.requester.request(
        "POST",
        plazaPath(contentType, { id, action: "download" }),
        { authenticated: false }
      );
      return true;
    } catch {
      return false;
    }
  }

  private async body(
    publication: PlazaUpdateInput["publication"]
  ): Promise<Record<string, unknown>> {
    const { title, overview } = publication;
    if (publication.contentType === "writing_sample")
      return {
        title,
        overview,
        ...(publication.sample
          ? { payload: writingToWire(publication.sample) }
          : {})
      };
    if (publication.contentType === "experience") {
      const records = recordsToWire(publication.records ?? []);
      if (Buffer.byteLength(JSON.stringify(records)) > PLAZA_RECORDS_MAX_BYTES)
        throw new MarketplaceClientError(
          "plaza.records_too_large",
          "手搓记录太多，请少选几条。"
        );
      return {
        title,
        overview,
        workspace_type: publication.workspaceType,
        payload: {
          content: publication.content,
          ...(records.length ? { records } : {})
        }
      };
    }
    // Samples may quote the author's own manuscript.
    const preset = {
      ...(await this.presets.get(publication.presetId)),
      samples: []
    };
    return { title, overview, payload: { preset } };
  }
}
