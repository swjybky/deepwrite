import { computed, ref, watch, type ComputedRef } from "vue";

export const DEFAULT_PROGRESSIVE_LIST_STEP = 10;

export interface UseProgressiveListOptions {
  initial?: number;
  step?: number;
  resetWhen?: () => unknown;
}

export interface ProgressiveListResult<T> {
  visibleItems: ComputedRef<readonly T[]>;
  totalCount: ComputedRef<number>;
  visibleCount: ComputedRef<number>;
  remainingCount: ComputedRef<number>;
  hasMore: ComputedRef<boolean>;
  loadMore: () => void;
  reset: () => void;
}

function normalizePositiveInt(value: number | undefined, fallback: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const normalized = Math.floor(value);
  return normalized > 0 ? normalized : fallback;
}

export function useProgressiveList<T>(
  source: () => readonly T[],
  options: UseProgressiveListOptions = {}
): ProgressiveListResult<T> {
  const initial = normalizePositiveInt(
    options.initial,
    DEFAULT_PROGRESSIVE_LIST_STEP
  );
  const step = normalizePositiveInt(
    options.step,
    DEFAULT_PROGRESSIVE_LIST_STEP
  );
  const limit = ref(initial);

  const items = computed(() => source());
  const totalCount = computed(() => items.value.length);
  const visibleItems = computed(() => items.value.slice(0, limit.value));
  const visibleCount = computed(() => visibleItems.value.length);
  const remainingCount = computed(() =>
    Math.max(0, totalCount.value - visibleCount.value)
  );
  const hasMore = computed(() => remainingCount.value > 0);

  function loadMore(): void {
    if (!hasMore.value) return;
    limit.value += step;
  }

  function reset(): void {
    limit.value = initial;
  }

  watch(totalCount, (nextCount) => {
    if (nextCount === 0 && limit.value !== initial) {
      limit.value = initial;
    }
  });

  if (options.resetWhen) {
    watch(options.resetWhen, () => {
      limit.value = initial;
    });
  }

  return {
    visibleItems,
    totalCount,
    visibleCount,
    remainingCount,
    hasMore,
    loadMore,
    reset
  };
}
