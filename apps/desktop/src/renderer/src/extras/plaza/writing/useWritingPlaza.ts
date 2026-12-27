import { reactive, ref, shallowRef } from "vue";
import type {
  PlazaApi,
  PlazaModelProvider,
  PlazaRankingRow,
  PlazaSort,
  PlazaWritingMetric,
  PlazaWritingSummary
} from "@deepwrite/contracts/renderer";
import { uiMessage } from "../../../ui-feedback";
import { marketplaceAccountError } from "../../../utils/marketplaceAccountError";
import { sharedT } from "../plazaLabels";
import { PLAZA_LIST_PAGE_SIZE, usePlazaList } from "../shell/usePlazaList";
import { writingT as t } from "./writingLabels";

export function useWritingPlaza(api: () => PlazaApi | undefined) {
  const view = ref<"samples" | "compare">("samples");
  const filters = reactive({
    query: "",
    modelId: "",
    /** Names a chosen model the list no longer offers. */
    modelName: "",
    sort: "latest" as PlazaSort
  });
  const ranking = reactive({
    byLevel: false,
    sort: "ai_flavor" as PlazaWritingMetric
  });
  const providers = shallowRef<readonly PlazaModelProvider[]>([]);
  const liking = reactive(new Set<string>());

  function plaza(): PlazaApi {
    const current = api();
    if (!current) throw new Error(t("loadFailed"));
    return current;
  }
  function report(error: unknown, fallback: string): void {
    uiMessage.error(marketplaceAccountError(error, fallback));
  }

  const samples = usePlazaList<PlazaWritingSummary>(
    async (page) => {
      const query = filters.query.trim();
      const result = await plaza().list({
        contentType: "writing_sample",
        ...(query ? { query } : {}),
        ...(filters.modelId ? { modelId: filters.modelId } : {}),
        sort: filters.sort,
        page,
        pageSize: PLAZA_LIST_PAGE_SIZE
      });
      return {
        ...result,
        items: result.items.filter(
          (item) => item.contentType === "writing_sample"
        )
      };
    },
    (error) => report(error, t("loadFailed"))
  );
  const compared = usePlazaList<PlazaRankingRow>(
    (page) =>
      plaza().writingRanking({
        ...ranking,
        page,
        pageSize: PLAZA_LIST_PAGE_SIZE
      }),
    (error) => report(error, t("rankingFailed"))
  );

  /** Reads the visible page again without leaving it. */
  function refresh(): Promise<void> {
    return view.value === "samples" ? samples.load() : compared.load();
  }

  async function loadModels(): Promise<void> {
    try {
      providers.value = await plaza().writingModels();
    } catch (error) {
      report(error, t("modelsFailed"));
    }
  }

  function filter(change: Partial<typeof filters>): Promise<void> {
    Object.assign(filters, change);
    return samples.load(1);
  }
  function rank(change: Partial<typeof ranking>): Promise<void> {
    Object.assign(ranking, change);
    return compared.load(1);
  }
  function show(next: "samples" | "compare"): Promise<void> {
    view.value = next;
    return refresh();
  }
  /** From the comparison to what a model wrote. */
  function showModel(row: PlazaRankingRow): Promise<void> {
    view.value = "samples";
    return filter({ query: "", modelId: row.modelId, modelName: row.model });
  }

  function patch(id: string, change: Partial<PlazaWritingSummary>): void {
    const item = samples.list.items.find((entry) => entry.id === id);
    if (item) Object.assign(item, change);
  }

  async function toggleLike(item: PlazaWritingSummary): Promise<void> {
    if (liking.has(item.id)) return;
    liking.add(item.id);
    try {
      const { liked, likeCount } = await plaza().like({
        contentType: "writing_sample",
        id: item.id,
        liked: !item.likedByMe
      });
      patch(item.id, { likedByMe: liked, likeCount });
    } catch (error) {
      report(error, sharedT("likeFailed"));
    } finally {
      liking.delete(item.id);
    }
  }

  return {
    view,
    filters,
    ranking,
    providers,
    samples: samples.list,
    compared: compared.list,
    liking,
    loadSamples: samples.load,
    loadCompared: compared.load,
    loadModels,
    refresh,
    filter,
    rank,
    show,
    showModel,
    patch,
    toggleLike
  };
}
