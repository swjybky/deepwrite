import type {
  RankBoardTarget,
  RankRadarApi,
  RankRefreshStatus
} from "@deepwrite/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick } from "vue";
import { useRankPlatform } from "./useRankPlatform";

const idle: RankRefreshStatus = {
  running: false,
  done: 0,
  total: 0,
  failed: 0,
  failure: null
};

function setup() {
  let heat = 10;
  const api = {
    open: vi.fn(async () => idle),
    status: vi.fn(async () => idle),
    refresh: vi.fn(async () => ({ ...idle, running: true })),
    board: vi.fn(async (target: RankBoardTarget) => ({
      ...target,
      updatedAt: 1,
      baselineDays: null,
      hasUnreadableTitles: false,
      categories: ["a", "b"].map((id, index) => ({
        categoryId: `${target.board}-${id}`,
        categoryName: id,
        bookCount: 40,
        heat: heat + index,
        heatChange: null,
        heatShare: 0.5,
        entryScore: 1
      }))
    })),
    books: vi.fn(async () => []),
    cover: vi.fn<RankRadarApi["cover"]>(async () => "data:image/png;base64,AA")
  } satisfies RankRadarApi;
  const onError = vi.fn();
  const scope = effectScope();
  const radar = scope.run(() =>
    useRankPlatform({
      api,
      platform: "fanqie",
      initialBoard: "female_new",
      onError
    })
  )!;
  return {
    api,
    onError,
    radar,
    scope,
    setHeat: (value: number) => {
      heat = value;
    }
  };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("useRankPlatform", () => {
  it("opens the hottest category and reloads when a refresh finishes", async () => {
    const { api, radar, scope, setHeat } = setup();
    await flush();
    expect(radar.category.value?.categoryId).toBe("female_new-b");

    await radar.refresh("all");
    setHeat(50);
    api.status.mockResolvedValueOnce({ ...idle, running: true, done: 3 });
    await vi.advanceTimersByTimeAsync(500);
    expect(radar.status.value).toMatchObject({ running: true, done: 3 });
    expect(api.board).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(api.board).toHaveBeenCalledTimes(2);
    expect(radar.category.value).toMatchObject({
      categoryId: "female_new-b",
      heat: 51
    });
    scope.stop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(api.status).toHaveBeenCalledTimes(2);
  });

  it("shows a board while the first scan is still running", async () => {
    const { api, radar, scope } = setup();
    await flush();
    const answer = api.board.getMockImplementation()!;
    api.board.mockImplementation(async (target) => ({
      ...(await answer(target)),
      categories: []
    }));
    api.status.mockResolvedValue({ ...idle, running: true });
    radar.board.value = "male_new";
    await flush();
    await radar.refresh("missing");
    expect(radar.category.value).toBeNull();
    api.board.mockImplementation(answer);
    await vi.advanceTimersByTimeAsync(500);
    expect(radar.category.value?.categoryId).toBe("male_new-b");
    const loads = api.board.mock.calls.length;
    await vi.advanceTimersByTimeAsync(1_500);
    expect(api.board).toHaveBeenCalledTimes(loads);
    scope.stop();
  });

  it("ignores a slow board that is no longer selected", async () => {
    const pending: Array<() => void> = [];
    const { api, radar } = setup();
    await flush();
    const answer = api.board.getMockImplementation()!;
    api.board.mockImplementation(async (target) => {
      await new Promise<void>((resolve) => pending.push(resolve));
      return answer(target);
    });
    radar.board.value = "male_new";
    await nextTick();
    radar.board.value = "male_read";
    await nextTick();
    pending[1]!();
    await flush();
    pending[0]!();
    await flush();
    expect(radar.view.value?.board).toBe("male_read");
    expect(radar.category.value?.categoryId).toBe("male_read-b");
  });

  it("loads a cover once and tries again after a miss", async () => {
    const { api, radar } = setup();
    await flush();
    api.cover.mockResolvedValueOnce(null);
    await radar.toggleBook("1");
    await radar.toggleBook("1");
    expect(radar.expandedId.value).toBe("");
    await radar.toggleBook("1");
    expect(radar.covers.value["1"]).toContain("data:image/png");
    await radar.toggleBook("1");
    await radar.toggleBook("1");
    expect(api.cover).toHaveBeenCalledTimes(2);
  });
});
