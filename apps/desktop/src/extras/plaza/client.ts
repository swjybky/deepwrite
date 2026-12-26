import {
  DwPresetSchema,
  MarketplaceLikeResultSchema,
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
  type PlazaPage,
  type PlazaPublication,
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
  parsePlazaDetail,
  parsePlazaPage,
  parsePlazaSummary,
  plazaListQuery,
  plazaPath
} from "./wire";

/** The skill marketplace account client: its session signs every request. */
export interface PlazaRequester {
  request(
    method: string,
    path: string,
    options: MarketplaceRequestOptions
  ): Promise<unknown>;
}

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
          authenticated: mine ? true : "optional"
        }
      )
    );
  }

  async publish(publication: PlazaPublication): Promise<PlazaDetail> {
    return parsePlazaDetail(
      await this.requester.request("POST", plazaPath(publication.contentType), {
        authenticated: true,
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
    publication: PlazaPublication
  ): Promise<Record<string, unknown>> {
    const { title, overview } = publication;
    if (publication.contentType === "experience")
      return {
        title,
        overview,
        workspace_type: publication.workspaceType,
        payload: { content: publication.content }
      };
    // Samples may quote the author's own manuscript.
    const preset = {
      ...(await this.presets.get(publication.presetId)),
      samples: []
    };
    return { title, overview, payload: { preset } };
  }
}
