import { describe, expect, it, vi } from "vitest";
import type { PlazaApi, PlazaRankingRow } from "@deepwrite/contracts";
import { useWritingPlaza } from "./useWritingPlaza";

function harness() {
  const list = vi.fn(async ({ page }: { page: number }) => ({
    items: [{ contentType: "writing_sample", id: `w${page}` }],
    page,
    total: 60,
    totalPages: 3
  }));
  const writingRanking = vi.fn(async ({ page }: { page: number }) => ({
    items: [],
    page,
    total: 0,
    totalPages: 1
  }));
  const plaza = useWritingPlaza(
    () => ({ list, writingRanking }) as unknown as PlazaApi
  );
  return { plaza, list, writingRanking };
}

describe("browsing writing samples", () => {
  it("keeps the page when shown again and returns to the first after filtering", async () => {
    const { plaza, list } = harness();
    await plaza.loadSamples(3);
    await plaza.show("compare");
    await plaza.show("samples");
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 3, pageSize: 20 })
    );
    await plaza.filter({ sort: "fluency" });
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, sort: "fluency" })
    );
  });

  it("opens the samples of a compared model without the earlier search", async () => {
    const { plaza, list, writingRanking } = harness();
    await plaza.filter({ query: "渡口" });
    await plaza.show("compare");
    await plaza.rank({ byLevel: true, sort: "appeal" });
    expect(writingRanking).toHaveBeenLastCalledWith(
      expect.objectContaining({ byLevel: true, sort: "appeal", page: 1 })
    );
    await plaza.showModel({
      modelId: "m1",
      model: "模型甲"
    } as PlazaRankingRow);
    expect(plaza.view.value).toBe("samples");
    expect(list).toHaveBeenLastCalledWith({
      contentType: "writing_sample",
      modelId: "m1",
      sort: "latest",
      page: 1,
      pageSize: 20
    });
  });
});
