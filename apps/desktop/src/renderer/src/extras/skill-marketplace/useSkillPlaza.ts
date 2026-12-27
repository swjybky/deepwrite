import { computed, reactive, ref, shallowRef } from "vue";
import type {
  CatalogSnapshot,
  DeepWriteApi,
  MarketplaceContentDetail,
  MarketplaceContentRef,
  MarketplaceContentSummary,
  MarketplaceContentType,
  MarketplaceInstallPreview,
  MarketplaceListFilter,
  MarketplaceSkillDetail,
  MarketplaceSkillKind,
  MarketplaceSource
} from "@deepwrite/contracts/renderer";
import { uiMessage } from "../../ui-feedback";
import type { PlazaAccount } from "../plaza/shell/usePlazaAccount";
import {
  PLAZA_LIST_PAGE_SIZE,
  usePlazaList
} from "../plaza/shell/usePlazaList";
import { skillPlazaError, skillPlazaT as t } from "./skillMarketplaceLabels";

export type SkillPlazaApi = Pick<DeepWriteApi, "marketplace">;
type SkillLikes = Pick<MarketplaceContentSummary, "likedByMe" | "likeCount">;

export interface SkillDetailSection {
  id: string;
  title: string;
  kind?: MarketplaceSkillKind;
  skills: MarketplaceSkillDetail[];
}

export interface SkillPlazaDetail {
  content: MarketplaceContentDetail;
  /** One section per member of a skill group; a single one otherwise. */
  sections: SkillDetailSection[];
  /** Unknown for an author's own item, which is loaded without its likes. */
  likes: SkillLikes | null;
}

export interface SkillPlazaOptions {
  api(): SkillPlazaApi | undefined;
  account: PlazaAccount;
  catalog(): CatalogSnapshot | null;
  onInstalled(): void;
}

const refKey = ({ contentType, id }: MarketplaceContentRef) =>
  `${contentType}:${id}`;

export function useSkillPlaza(options: SkillPlazaOptions) {
  const { account } = options;
  const filters = reactive({
    query: "",
    contentType: "" as MarketplaceContentType | "",
    kind: "" as MarketplaceSkillKind | "",
    sort: "latest" as NonNullable<MarketplaceListFilter["sort"]>
  });
  const detail = shallowRef<SkillPlazaDetail | null>(null);
  const detailPending = ref(false);
  const installPreview = shallowRef<MarketplaceInstallPreview | null>(null);
  const installTargetLibraryId = ref("");
  const installPending = ref(false);

  const failed = (error: unknown, fallback: string) =>
    account.failed(error, fallback, skillPlazaError);

  function marketplace(): SkillPlazaApi["marketplace"] {
    const api = options.api();
    if (!api) throw new Error(t("desktopCapabilitiesAreUnavailable"));
    return api.marketplace;
  }

  const { list: browse, load: loadBrowse } = usePlazaList(
    (page) => {
      const query = filters.query.trim();
      return marketplace().list({
        ...(query ? { query } : {}),
        ...(filters.contentType ? { contentType: filters.contentType } : {}),
        ...(filters.contentType === "library" && filters.kind
          ? { kind: filters.kind }
          : {}),
        sort: filters.sort,
        page,
        pageSize: PLAZA_LIST_PAGE_SIZE
      });
    },
    (error) => failed(error, t("couldNotLoadTheMarketplace"))
  );

  const installedVersions = computed(() => {
    const versions = new Set<string>();
    function add(source: MarketplaceSource | undefined): void {
      if (source)
        versions.add(
          `${source.contentType}:${source.contentId}:${source.version}`
        );
    }
    const catalog = options.catalog();
    for (const library of catalog?.skills ?? []) {
      add(library.marketplaceSource);
      for (const entry of library.entries) add(entry.marketplaceSource);
    }
    for (const group of catalog?.skillGroups ?? [])
      add(group.marketplaceSource);
    return versions;
  });
  const isInstalled = (item: MarketplaceContentRef & { version: number }) =>
    installedVersions.value.has(`${refKey(item)}:${item.version}`);

  async function loadSections(
    content: MarketplaceContentDetail,
    load: (ref: MarketplaceContentRef) => Promise<MarketplaceContentDetail>
  ): Promise<SkillDetailSection[]> {
    if (content.contentType !== "group")
      return [
        {
          id: content.id,
          title: content.title,
          skills: content.contentType === "skill" ? [content] : content.skills
        }
      ];
    const members = await Promise.all(
      content.items.map(({ contentType, id }) => load({ contentType, id }))
    );
    return members.flatMap((member): SkillDetailSection[] =>
      member.contentType === "group"
        ? []
        : [
            {
              id: refKey(member),
              title: member.title,
              ...(member.contentType === "library"
                ? { kind: member.kind, skills: member.skills }
                : { skills: [member] })
            }
          ]
    );
  }

  async function openDetail(
    item: MarketplaceContentRef & Partial<SkillLikes>,
    owned = false
  ): Promise<void> {
    if (detailPending.value) return;
    detailPending.value = true;
    try {
      const api = marketplace();
      const load = (ref: MarketplaceContentRef) =>
        owned ? api.myDetail(ref) : api.detail(ref);
      const content = await load({
        contentType: item.contentType,
        id: item.id
      });
      const { likedByMe, likeCount } = item;
      detail.value = {
        content,
        sections: await loadSections(content, load),
        likes:
          likedByMe === undefined || likeCount === undefined
            ? null
            : { likedByMe, likeCount }
      };
    } catch (error) {
      await failed(error, t("couldNotLoadContentDetails"));
    } finally {
      detailPending.value = false;
    }
  }

  function applyLikes(ref: MarketplaceContentRef, likes: SkillLikes): void {
    for (const item of browse.items)
      if (refKey(item) === refKey(ref)) Object.assign(item, likes);
    if (detail.value?.likes && refKey(detail.value.content) === refKey(ref))
      detail.value = { ...detail.value, likes };
  }

  function toggleLike({
    contentType,
    id,
    likedByMe,
    likeCount
  }: MarketplaceContentRef & SkillLikes): void {
    account.requireLogin(async () => {
      const ref = { contentType, id };
      const liked = !likedByMe;
      applyLikes(ref, {
        likedByMe: liked,
        likeCount: Math.max(0, likeCount + (liked ? 1 : -1))
      });
      try {
        const result = await marketplace().like({ ...ref, liked });
        applyLikes(ref, {
          likedByMe: result.liked,
          likeCount: result.likeCount
        });
        // A list requested before the like still has the old state.
        if (browse.loading) void loadBrowse();
      } catch (error) {
        applyLikes(ref, { likedByMe, likeCount });
        await failed(error, t("likeFailedThePreviousStateWasRestored"));
      }
    });
  }

  async function prepareInstall(
    item: MarketplaceContentRef & { version: number }
  ): Promise<void> {
    if (installPending.value || isInstalled(item)) return;
    installPending.value = true;
    try {
      installPreview.value = await marketplace().previewInstall({
        contentType: item.contentType,
        id: item.id
      });
      installTargetLibraryId.value = "";
    } catch (error) {
      uiMessage.error(
        skillPlazaError(error, t("couldNotLoadInstallationPreview"))
      );
    } finally {
      installPending.value = false;
    }
  }

  async function confirmInstall(): Promise<void> {
    const preview = installPreview.value;
    if (!preview || installPending.value) return;
    installPending.value = true;
    try {
      const { contentType, id } = preview.ref;
      const result = await marketplace().install({
        ref: { contentType, id },
        ...(contentType === "skill" && installTargetLibraryId.value
          ? { targetLibraryId: installTargetLibraryId.value }
          : {})
      });
      if (result.alreadyInstalled)
        uiMessage.info(t("thisVersionIsAlreadyInstalled"));
      else if (!result.downloadCounted)
        uiMessage.warning(
          t("skillsWereInstalledLocallyButTheRemoteDownloadCount")
        );
      else uiMessage.success(t("installedValue", { arg0: result.title }));
      installPreview.value = null;
      options.onInstalled();
    } catch (error) {
      uiMessage.error(skillPlazaError(error, t("couldNotInstallSkillContent")));
    } finally {
      installPending.value = false;
    }
  }

  return {
    catalog: options.catalog,
    filters,
    browse,
    detail,
    installPreview,
    installTargetLibraryId,
    installPending,
    loadBrowse,
    isInstalled,
    openDetail,
    toggleLike,
    prepareInstall,
    confirmInstall
  };
}

export type SkillPlazaController = ReturnType<typeof useSkillPlaza>;
