import { reactive, shallowRef } from "vue";
import {
  plazaPresetId,
  type DeepWriteApi,
  type PlazaContentType,
  type PlazaDetail,
  type PlazaExperienceDetail,
  type PlazaSort,
  type PlazaSummary,
  type PlazaWorkspaceType
} from "@deepwrite/contracts/renderer";
import { uiMessage } from "../../ui-feedback";
import { plazaT as t, sharedT } from "./plazaLabels";
import type { PlazaAccount } from "./shell/usePlazaAccount";
import { PLAZA_LIST_PAGE_SIZE, usePlazaList } from "./shell/usePlazaList";

export type PlazaPageApi = Pick<
  DeepWriteApi,
  "marketplace" | "plaza" | "dwPreset" | "manualRevisions"
>;

export interface PlazaOptions {
  contentType: PlazaContentType;
  api(): PlazaPageApi | undefined;
  account: PlazaAccount;
}

export function usePlaza(options: PlazaOptions) {
  const { account, contentType } = options;
  const filters = reactive({
    query: "",
    workspaceType: "" as PlazaWorkspaceType | "",
    sort: "latest" as PlazaSort
  });
  const detail = shallowRef<PlazaDetail | null>(null);
  /** The experience whose target books are being chosen. */
  const loadTarget = shallowRef<PlazaExperienceDetail | null>(null);
  /** Items with a request in flight; their buttons wait for it. */
  const busy = reactive(new Set<string>());
  const localPresetIds = shallowRef<ReadonlySet<string>>(new Set());
  async function run(
    item: Pick<PlazaSummary, "id">,
    fallback: string,
    task: (api: PlazaPageApi) => Promise<void>
  ): Promise<void> {
    const api = options.api();
    if (!api || busy.has(item.id)) return;
    busy.add(item.id);
    try {
      await task(api);
    } catch (error) {
      await account.failed(error, fallback);
    } finally {
      busy.delete(item.id);
    }
  }

  const { list: browse, load: loadBrowse } = usePlazaList(
    (page) => {
      const api = options.api();
      if (!api) throw new Error(sharedT("desktopUnavailable"));
      const query = filters.query.trim();
      return api.plaza.list({
        contentType,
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

  async function loadLocalPresets(): Promise<void> {
    if (contentType !== "dw_preset") return;
    try {
      const local = await options.api()?.dwPreset.list();
      localPresetIds.value = new Set(local?.presets.map(({ id }) => id));
    } catch {
      // Installing again is harmless, so an unknown state stays installable.
    }
  }

  function patch(id: string, change: Partial<PlazaSummary>): void {
    for (const item of browse.items)
      if (item.id === id) Object.assign(item, change);
    if (detail.value?.id === id)
      detail.value = { ...detail.value, ...change } as PlazaDetail;
  }

  const openDetail = (item: Pick<PlazaSummary, "id">, own = false) =>
    run(item, t("detailFailed"), async (api) => {
      detail.value = await api.plaza.detail({
        contentType,
        id: item.id,
        mine: own
      });
    });

  const like = (item: PlazaSummary) =>
    run(item, sharedT("likeFailed"), async (api) => {
      const result = await api.plaza.like({
        contentType,
        id: item.id,
        liked: !item.likedByMe
      });
      patch(item.id, { likedByMe: result.liked, likeCount: result.likeCount });
      // A list requested before the like still has the old state.
      if (browse.loading) void loadBrowse();
    });
  function toggleLike(item: PlazaSummary): void {
    account.requireLogin(() => void like(item));
  }

  function useAction(item: PlazaSummary): { label: string; disabled: boolean } {
    const listed = item.status === "published" && item.enabled;
    const waiting = busy.has(item.id);
    if (item.contentType === "experience")
      return { label: t("load"), disabled: waiting || !listed };
    if (localPresetIds.value.has(plazaPresetId(item.id, item.version)))
      return { label: sharedT("installed"), disabled: true };
    const olderPrefix = plazaPresetId(item.id, 0).slice(0, -1);
    const older = [...localPresetIds.value].some((id) =>
      id.startsWith(olderPrefix)
    );
    return {
      label: older
        ? sharedT("installUpdate", { version: item.version })
        : sharedT("install"),
      disabled: waiting || !listed
    };
  }

  /** Installs a preset, or asks which books an experience goes into. */
  async function use(item: PlazaSummary): Promise<void> {
    if (useAction(item).disabled) return;
    if (item.contentType === "experience")
      return run(item, t("detailFailed"), async (api) => {
        const loaded = await api.plaza.detail({ contentType, id: item.id });
        if (loaded.contentType === "experience") loadTarget.value = loaded;
      });
    return run(item, t("installFailed"), async (api) => {
      const result = await api.plaza.installPreset({ id: item.id });
      if (result.downloadCounted)
        patch(item.id, { downloadCount: item.downloadCount + 1 });
      uiMessage.success(t("installedAs", { name: result.preset.name }));
      await loadLocalPresets();
    });
  }

  /** Called once the experience reached at least one book. */
  async function experienceLoaded(item: PlazaSummary): Promise<void> {
    if (await options.api()?.plaza.countDownload({ contentType, id: item.id }))
      patch(item.id, { downloadCount: item.downloadCount + 1 });
  }

  return {
    contentType,
    browse,
    filters,
    detail,
    loadTarget,
    busy,
    loadBrowse,
    loadLocalPresets,
    openDetail,
    toggleLike,
    useAction,
    use,
    experienceLoaded
  };
}

export type PlazaController = ReturnType<typeof usePlaza>;
