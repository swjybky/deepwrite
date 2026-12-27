import { reactive } from "vue";

export const PLAZA_LIST_PAGE_SIZE = 20;

export interface PlazaListPage<Item> {
  items: Item[];
  page: number;
  total: number;
  totalPages: number;
}

/** One paged list; an older answer never replaces a newer one. */
export function usePlazaList<Item>(
  fetch: (page: number) => Promise<PlazaListPage<Item>>,
  onError: (error: unknown) => Promise<void> | void
) {
  const list = reactive({
    items: [],
    page: 1,
    total: 0,
    totalPages: 0,
    loading: false
  }) as PlazaListPage<Item> & { loading: boolean };
  let latest = 0;

  async function load(page = list.page): Promise<void> {
    const request = ++latest;
    list.loading = true;
    try {
      let result = await fetch(page);
      // The page emptied, for example after deleting its last item.
      if (result.items.length === 0 && page > 1 && request === latest)
        result = await fetch(
          Math.max(1, Math.min(page - 1, result.totalPages))
        );
      if (request !== latest) return;
      const { items, page: loaded, total, totalPages } = result;
      Object.assign(list, { items, page: loaded, total, totalPages });
    } catch (error) {
      if (request === latest) await onError(error);
    } finally {
      if (request === latest) list.loading = false;
    }
  }

  function clear(): void {
    latest += 1;
    Object.assign(list, {
      items: [],
      page: 1,
      total: 0,
      totalPages: 0,
      loading: false
    });
  }

  return { list, load, clear };
}
