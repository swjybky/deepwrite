import type {
  RankBoardId,
  RankBoardView,
  RankBookRow,
  RankPlatformId,
  RankRadarApi,
  RankRefreshStatus
} from "@deepwrite/contracts";
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";
import { sortCategories, type RankSort } from "./rankFormat";

const POLL_INTERVAL_MS = 500;

/** Boards, selection and refresh progress of one platform tab. */
export function useRankPlatform(options: {
  api: RankRadarApi;
  platform: RankPlatformId;
  initialBoard: RankBoardId;
  onError(error: unknown): void;
}) {
  const { api, platform } = options;
  const board = ref<RankBoardId>(options.initialBoard);
  const view = shallowRef<RankBoardView | null>(null);
  const books = shallowRef<RankBookRow[]>([]);
  const status = shallowRef<RankRefreshStatus | null>(null);
  const sort = ref<RankSort>("heat");
  const categoryId = ref("");
  const covers = shallowRef<Readonly<Record<string, string | null>>>({});
  const expandedId = ref("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const categories = computed(() =>
    sortCategories(view.value?.categories ?? [], sort.value)
  );
  const category = computed(
    () =>
      categories.value.find((item) => item.categoryId === categoryId.value) ??
      null
  );

  /** Reads the visible board again; a newer selection wins. */
  async function load(): Promise<void> {
    const target = { platform, board: board.value };
    try {
      const next = await api.board(target);
      if (disposed || target.board !== board.value) return;
      view.value = next;
      if (!category.value)
        categoryId.value = categories.value[0]?.categoryId ?? "";
      await loadBooks();
    } catch (error) {
      if (!disposed) options.onError(error);
    }
  }

  async function loadBooks(): Promise<void> {
    const target = {
      platform,
      board: board.value,
      categoryId: categoryId.value
    };
    const rows = target.categoryId ? await api.books(target) : [];
    if (
      disposed ||
      target.board !== board.value ||
      target.categoryId !== categoryId.value
    )
      return;
    books.value = rows;
  }

  function follow(next: RankRefreshStatus): void {
    if (disposed) return;
    const finished = status.value?.running && !next.running;
    status.value = next;
    clearTimeout(timer);
    if (next.running) {
      timer = setTimeout(() => {
        void api.status(platform).then(follow, options.onError);
      }, POLL_INTERVAL_MS);
      // The first scan shows each board as soon as it is saved.
      if (view.value && !view.value.categories.length) void load();
    } else if (finished) void load();
  }

  async function refresh(scope: "all" | "missing"): Promise<void> {
    try {
      follow(await api.refresh(platform, scope));
    } catch (error) {
      options.onError(error);
    }
  }

  async function selectCategory(id: string): Promise<void> {
    if (id === categoryId.value) return;
    categoryId.value = id;
    expandedId.value = "";
    books.value = [];
    try {
      await loadBooks();
    } catch (error) {
      if (!disposed) options.onError(error);
    }
  }

  async function toggleBook(bookId: string): Promise<void> {
    expandedId.value = expandedId.value === bookId ? "" : bookId;
    if (!expandedId.value || covers.value[bookId]) return;
    const cover = await api
      .cover({
        platform,
        board: board.value,
        categoryId: categoryId.value,
        bookId
      })
      .catch(() => null);
    if (!disposed) covers.value = { ...covers.value, [bookId]: cover };
  }

  watch(board, () => {
    view.value = null;
    books.value = [];
    categoryId.value = "";
    expandedId.value = "";
    void load();
  });

  onScopeDispose(() => {
    disposed = true;
    clearTimeout(timer);
  });

  void load();
  void api.open(platform).then(follow, options.onError);

  return {
    board,
    view,
    books,
    status,
    sort,
    categories,
    category,
    covers,
    expandedId,
    refresh,
    selectCategory,
    toggleBook
  };
}
