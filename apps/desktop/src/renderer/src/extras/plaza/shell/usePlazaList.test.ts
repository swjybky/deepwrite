import { describe, expect, it, vi } from "vitest";
import { usePlazaList, type PlazaListPage } from "./usePlazaList";

const pageOf = (
  items: string[],
  page = 1,
  totalPages = 1
): PlazaListPage<string> => ({
  items,
  page,
  total: items.length,
  totalPages
});

describe("plaza list", () => {
  it("shows the newest answer even when an older one arrives later", async () => {
    let answerFirst!: (page: PlazaListPage<string>) => void;
    const fetch = vi
      .fn<(page: number) => Promise<PlazaListPage<string>>>()
      .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce(pageOf(["new"]));
    const { list, load } = usePlazaList(fetch, vi.fn());
    const first = load(1);
    await load(1);
    answerFirst(pageOf(["old"]));
    await first;
    expect(list).toMatchObject({ items: ["new"], loading: false });
  });

  it("falls back to the last page once the current one is empty", async () => {
    const fetch = vi.fn(async (page: number) =>
      page > 2 ? pageOf([], page, 2) : pageOf(["kept"], page, 2)
    );
    const { list, load } = usePlazaList(fetch, vi.fn());
    await load(3);
    expect(list).toMatchObject({ items: ["kept"], page: 2 });
  });

  it("keeps the shown page when loading another one fails", async () => {
    const fetch = vi
      .fn<(page: number) => Promise<PlazaListPage<string>>>()
      .mockResolvedValueOnce(pageOf(["shown"], 1, 2))
      .mockRejectedValueOnce(new Error("offline"));
    const onError = vi.fn();
    const { list, load } = usePlazaList(fetch, onError);
    await load(1);
    await load(2);
    expect(onError).toHaveBeenCalledOnce();
    expect(list).toMatchObject({ items: ["shown"], page: 1, loading: false });
  });
});
