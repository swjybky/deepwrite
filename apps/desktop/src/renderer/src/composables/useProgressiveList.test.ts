import { nextTick, ref } from "vue";
import { describe, expect, it } from "vitest";
import { useProgressiveList } from "./useProgressiveList";

describe("useProgressiveList", () => {
  it("renders all items without load-more when total is at most 10", () => {
    const items = ref(Array.from({ length: 10 }, (_, i) => i + 1));
    const list = useProgressiveList(() => items.value);

    expect(list.visibleItems.value).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(list.totalCount.value).toBe(10);
    expect(list.visibleCount.value).toBe(10);
    expect(list.remainingCount.value).toBe(0);
    expect(list.hasMore.value).toBe(false);
  });

  it("renders first 10 items by default and expands by 10 per loadMore until exhausted", () => {
    const items = ref(Array.from({ length: 25 }, (_, i) => i + 1));
    const list = useProgressiveList(() => items.value);

    expect(list.visibleCount.value).toBe(10);
    expect(list.remainingCount.value).toBe(15);
    expect(list.hasMore.value).toBe(true);
    expect(list.visibleItems.value[0]).toBe(1);
    expect(list.visibleItems.value[9]).toBe(10);

    list.loadMore();
    expect(list.visibleCount.value).toBe(20);
    expect(list.remainingCount.value).toBe(5);
    expect(list.hasMore.value).toBe(true);

    list.loadMore();
    expect(list.visibleCount.value).toBe(25);
    expect(list.remainingCount.value).toBe(0);
    expect(list.hasMore.value).toBe(false);

    // Extra calls after exhaustion stay idempotent.
    list.loadMore();
    expect(list.visibleCount.value).toBe(25);
    expect(list.hasMore.value).toBe(false);
  });

  it("resets back to initial limit when resetWhen key changes or list empties", async () => {
    const filter = ref("all");
    const items = ref(Array.from({ length: 22 }, (_, i) => i + 1));
    const list = useProgressiveList(() => items.value, {
      resetWhen: () => filter.value
    });

    list.loadMore();
    expect(list.visibleCount.value).toBe(20);

    filter.value = "book-1";
    await nextTick();
    expect(list.visibleCount.value).toBe(10);

    list.loadMore();
    expect(list.visibleCount.value).toBe(20);

    items.value = [];
    await nextTick();
    items.value = Array.from({ length: 18 }, (_, i) => i + 1);
    await nextTick();
    expect(list.visibleCount.value).toBe(10);
    expect(list.hasMore.value).toBe(true);
  });
});
