import { computed, reactive, ref, shallowRef } from "vue";
import {
  plazaPresetId,
  type DeepWriteApi,
  type MarketplaceSession,
  type PlazaContentType,
  type PlazaDetail,
  type PlazaExperienceDetail,
  type PlazaListInput,
  type PlazaSort,
  type PlazaSummary,
  type PlazaWorkspaceType
} from "@deepwrite/contracts/renderer";
import { uiMessage } from "../../ui-feedback";
import { marketplaceAccountError } from "../../utils/marketplaceAccountError";
import { plazaT as t, sharedT } from "./plazaLabels";

export const PLAZA_PAGE_SIZE = 24;
export type PlazaTab = "browse" | "mine" | "publish";
export type PlazaPageApi = Pick<
  DeepWriteApi,
  "marketplace" | "plaza" | "dwPreset" | "manualRevisions"
>;

export interface PlazaOptions {
  contentType: PlazaContentType;
  api(): PlazaPageApi | undefined;
  initialSession: MarketplaceSession | null;
  onSessionChange(session: MarketplaceSession): void;
}

const emptyList = () => ({
  items: [] as PlazaSummary[],
  page: 1,
  total: 0,
  totalPages: 0,
  loading: false
});

export function usePlaza(options: PlazaOptions) {
  const { contentType } = options;
  const session = ref(options.initialSession);
  const tab = ref<PlazaTab>("browse");
  const browse = reactive(emptyList());
  const mine = reactive(emptyList());
  const filters = reactive({
    query: "",
    workspaceType: "" as PlazaWorkspaceType | "",
    sort: "latest" as PlazaSort
  });
  const detail = shallowRef<PlazaDetail | null>(null);
  /** The experience whose target books are being chosen. */
  const loadTarget = shallowRef<PlazaExperienceDetail | null>(null);
  const deleteTarget = shallowRef<PlazaSummary | null>(null);
  const deletePending = ref(false);
  /** Items with a request in flight; their buttons wait for it. */
  const busy = reactive(new Set<string>());
  const localPresetIds = shallowRef<ReadonlySet<string>>(new Set());
  /** The newest request per list; an older answer must not replace it. */
  const latest = new Map<object, symbol>();
  const authenticated = computed(() => session.value?.authenticated === true);

  function applySession(next: MarketplaceSession): void {
    session.value = next;
    options.onSessionChange(next);
  }

  async function failed(error: unknown, fallback: string): Promise<void> {
    uiMessage.error(marketplaceAccountError(error, fallback));
    try {
      const next = await options.api()?.marketplace.session();
      if (next) applySession(next);
    } catch {
      // Keep the current view when the session itself is unreachable.
    }
  }

  async function run(
    item: PlazaSummary,
    fallback: string,
    task: (api: PlazaPageApi) => Promise<void>
  ): Promise<void> {
    const api = options.api();
    if (!api || busy.has(item.id)) return;
    busy.add(item.id);
    try {
      await task(api);
    } catch (error) {
      await failed(error, fallback);
    } finally {
      busy.delete(item.id);
    }
  }

  async function loadList(
    list: typeof browse,
    input: Omit<PlazaListInput, "contentType" | "pageSize">,
    fallback: string
  ): Promise<void> {
    const api = options.api();
    if (!api || !authenticated.value) return;
    const request = Symbol();
    latest.set(list, request);
    const isLatest = () => latest.get(list) === request;
    list.loading = true;
    try {
      const page = await api.plaza.list({
        ...input,
        contentType,
        pageSize: PLAZA_PAGE_SIZE
      });
      if (isLatest()) Object.assign(list, page);
    } catch (error) {
      if (isLatest()) await failed(error, fallback);
    } finally {
      if (isLatest()) list.loading = false;
    }
  }

  const loadBrowse = (page = browse.page) =>
    loadList(
      browse,
      {
        ...(filters.query.trim() ? { query: filters.query.trim() } : {}),
        ...(filters.workspaceType
          ? { workspaceType: filters.workspaceType }
          : {}),
        sort: filters.sort,
        page
      },
      t("loadFailed")
    );
  const loadMine = (page = mine.page) =>
    loadList(mine, { mine: true, page }, t("loadMineFailed"));

  async function loadLocalPresets(): Promise<void> {
    if (contentType !== "dw_preset") return;
    try {
      const local = await options.api()?.dwPreset.list();
      localPresetIds.value = new Set(local?.presets.map(({ id }) => id));
    } catch {
      // Installing again is harmless, so an unknown state stays installable.
    }
  }

  async function loadAll(): Promise<void> {
    await Promise.all([loadBrowse(1), loadMine(1), loadLocalPresets()]);
  }

  async function restoreSession(): Promise<void> {
    const api = options.api();
    if (!api) return;
    try {
      applySession(await api.marketplace.session());
      await loadAll();
    } catch (error) {
      uiMessage.error(marketplaceAccountError(error, sharedT("restoreFailed")));
    }
  }

  async function signedIn(next: MarketplaceSession): Promise<void> {
    applySession(next);
    await loadAll();
  }

  async function logout(): Promise<void> {
    const api = options.api();
    if (!api) return;
    try {
      applySession(await api.marketplace.logout());
      Object.assign(browse, emptyList());
      Object.assign(mine, emptyList());
      uiMessage.success(sharedT("signedOut"));
    } catch (error) {
      uiMessage.error(marketplaceAccountError(error, sharedT("signOutFailed")));
    }
  }

  function patch(id: string, change: Partial<PlazaSummary>): void {
    for (const item of [...browse.items, ...mine.items])
      if (item.id === id) Object.assign(item, change);
    if (detail.value?.id === id)
      detail.value = { ...detail.value, ...change } as PlazaDetail;
  }

  const openDetail = (item: PlazaSummary, own = false) =>
    run(item, t("detailFailed"), async (api) => {
      detail.value = await api.plaza.detail({
        contentType,
        id: item.id,
        mine: own
      });
    });

  const toggleLike = (item: PlazaSummary) =>
    run(item, sharedT("likeFailed"), async (api) => {
      const result = await api.plaza.like({
        contentType,
        id: item.id,
        liked: !item.likedByMe
      });
      patch(item.id, { likedByMe: result.liked, likeCount: result.likeCount });
    });

  const setEnabled = (item: PlazaSummary, enabled: boolean) =>
    run(item, sharedT("toggleFailed"), async (api) => {
      const updated = await api.plaza.setEnabled({
        contentType,
        id: item.id,
        enabled
      });
      patch(item.id, updated);
      uiMessage.success(
        t(
          !updated.enabled
            ? "disabled"
            : updated.status === "published"
              ? "enabledPublished"
              : "enabledPending"
        )
      );
    });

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

  async function confirmDelete(): Promise<void> {
    const target = deleteTarget.value;
    if (!target || deletePending.value) return;
    deletePending.value = true;
    await run(target, t("deleteFailed"), async (api) => {
      await api.plaza.delete({ contentType, id: target.id });
      deleteTarget.value = null;
      browse.items = browse.items.filter(({ id }) => id !== target.id);
      uiMessage.success(t("deletedNotice"));
      await loadMine();
    });
    deletePending.value = false;
  }

  return {
    contentType,
    session,
    authenticated,
    tab,
    browse,
    mine,
    filters,
    detail,
    loadTarget,
    deleteTarget,
    deletePending,
    busy,
    applySession,
    restoreSession,
    signedIn,
    logout,
    loadBrowse,
    loadMine,
    openDetail,
    toggleLike,
    setEnabled,
    useAction,
    use,
    experienceLoaded,
    confirmDelete
  };
}

export type PlazaController = ReturnType<typeof usePlaza>;
