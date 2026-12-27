import { computed, reactive, ref, shallowRef } from "vue";
import type {
  AgentTeamCatalogSnapshot,
  AgentTeamMarketplaceDetail,
  AgentTeamMarketplaceSort,
  AgentTeamMarketplaceSummary,
  AgentTeamWorkspaceType,
  DeepWriteApi
} from "@deepwrite/contracts";
import { teamPlazaT } from "./teamPlazaLabels";
import { uiMessage } from "../../ui-feedback";
import type { PlazaAccount } from "../plaza/shell/usePlazaAccount";
import {
  PLAZA_LIST_PAGE_SIZE,
  usePlazaList
} from "../plaza/shell/usePlazaList";

const t = teamPlazaT;

export type TeamPlazaApi = Pick<DeepWriteApi, "agentTeamMarketplace">;

export interface TeamPlazaOptions {
  api(): TeamPlazaApi | undefined;
  catalog(): AgentTeamCatalogSnapshot | null;
  account: PlazaAccount;
  onCatalogChange(catalog: AgentTeamCatalogSnapshot): void;
}

export function useTeamPlaza(options: TeamPlazaOptions) {
  const { account } = options;
  const filters = reactive({
    query: "",
    workspaceType: "" as AgentTeamWorkspaceType | "",
    sort: "latest" as AgentTeamMarketplaceSort
  });
  const detail = shallowRef<AgentTeamMarketplaceDetail | null>(null);
  const detailLoadingId = ref("");
  const installing = reactive(new Set<string>());
  /** Highest locally installed plaza version per remote team id. */
  const installedVersions = computed(() => {
    const versions = new Map<string, number>();
    for (const team of options.catalog()?.teams ?? []) {
      const source = team.marketplaceSource;
      if (source && (versions.get(source.teamId) ?? 0) < source.version) {
        versions.set(source.teamId, source.version);
      }
    }
    return versions;
  });

  function setFilter<Key extends keyof typeof filters>(
    key: Key,
    value: (typeof filters)[Key]
  ): void {
    filters[key] = value;
  }

  const { list: browse, load: loadBrowse } = usePlazaList(
    (page) => {
      const api = options.api();
      if (!api) throw new Error(t("desktopUnavailable"));
      const query = filters.query.trim();
      return api.agentTeamMarketplace.list({
        ...(query ? { query } : {}),
        ...(filters.workspaceType
          ? { workspaceType: filters.workspaceType }
          : {}),
        sort: filters.sort,
        page,
        pageSize: PLAZA_LIST_PAGE_SIZE
      });
    },
    (error) => account.failed(error, t("loadFailed"))
  );

  async function openDetail(
    item: Pick<AgentTeamMarketplaceSummary, "id">,
    owned = false
  ): Promise<void> {
    const api = options.api();
    if (!api || detailLoadingId.value) return;
    detailLoadingId.value = item.id;
    try {
      detail.value = owned
        ? await api.agentTeamMarketplace.myDetail({ id: item.id })
        : await api.agentTeamMarketplace.detail({ id: item.id });
    } catch (error: unknown) {
      await account.failed(error, t("detailFailed"));
    } finally {
      detailLoadingId.value = "";
    }
  }

  function patchSummaries(
    id: string,
    patch: Partial<AgentTeamMarketplaceSummary>
  ): void {
    for (const item of browse.items) {
      if (item.id === id) Object.assign(item, patch);
    }
    if (detail.value?.id === id) detail.value = { ...detail.value, ...patch };
  }

  function toggleLike(item: AgentTeamMarketplaceSummary): void {
    account.requireLogin(() => void like(item));
  }

  async function like(item: AgentTeamMarketplaceSummary): Promise<void> {
    const api = options.api();
    if (!api) return;
    const previous = { likedByMe: item.likedByMe, likeCount: item.likeCount };
    const liked = !previous.likedByMe;
    patchSummaries(item.id, {
      likedByMe: liked,
      likeCount: Math.max(0, previous.likeCount + (liked ? 1 : -1))
    });
    try {
      const result = await api.agentTeamMarketplace.like({
        id: item.id,
        liked
      });
      patchSummaries(item.id, {
        likedByMe: result.liked,
        likeCount: result.likeCount
      });
      // A list requested before the like still has the old state.
      if (browse.loading) void loadBrowse();
    } catch (error: unknown) {
      patchSummaries(item.id, previous);
      await account.failed(error, t("likeFailed"));
    }
  }

  function installAction(item: AgentTeamMarketplaceSummary): {
    label: string;
    disabled: boolean;
  } {
    const installed = installedVersions.value.get(item.id);
    if (installing.has(item.id))
      return { label: t("installing"), disabled: true };
    if (installed !== undefined && installed >= item.version) {
      return { label: t("installed"), disabled: true };
    }
    return {
      label:
        installed === undefined
          ? t("install")
          : t("installUpdate", { version: item.version }),
      disabled: item.status !== "published" || !item.enabled
    };
  }

  /** Installs run independently; the team store serializes their writes. */
  async function install(item: AgentTeamMarketplaceSummary): Promise<void> {
    const api = options.api();
    if (!api || installAction(item).disabled) return;
    installing.add(item.id);
    try {
      const result = await api.agentTeamMarketplace.install({ id: item.id });
      options.onCatalogChange(result.catalog);
      if (result.downloadCounted) {
        patchSummaries(item.id, { downloadCount: item.downloadCount + 1 });
      }
      uiMessage.success(t("installedAs", { name: result.teamName }));
    } catch (error: unknown) {
      await account.failed(error, t("installFailed"));
    } finally {
      installing.delete(item.id);
    }
  }

  return {
    browse,
    filters,
    detail,
    detailLoadingId,
    installAction,
    setFilter,
    loadBrowse,
    openDetail,
    toggleLike,
    install
  };
}

export type TeamPlazaController = ReturnType<typeof useTeamPlaza>;
