import { effectScope, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useConversationActivityClock } from "./useConversationActivityClock";

afterEach(() => vi.useRealTimers());

describe("conversation activity clock", () => {
  it("runs only for active labels and releases its timer on completion or unmount", async () => {
    vi.useFakeTimers();
    const active = ref(false);
    const scope = effectScope();
    const now = scope.run(() =>
      useConversationActivityClock(() => active.value)
    )!;
    expect(vi.getTimerCount()).toBe(0);
    active.value = true;
    await nextTick();
    const start = now.value;
    vi.advanceTimersByTime(2_000);
    expect(now.value).toBe(start + 2_000);
    expect(vi.getTimerCount()).toBe(1);
    active.value = false;
    await nextTick();
    expect(vi.getTimerCount()).toBe(0);
    active.value = true;
    await nextTick();
    scope.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("shares a single 1s interval across multiple active clocks", async () => {
    vi.useFakeTimers();
    const a = ref(true);
    const b = ref(true);
    const c = ref(true);
    const scope = effectScope();
    const clocks = scope.run(() => [
      useConversationActivityClock(() => a.value),
      useConversationActivityClock(() => b.value),
      useConversationActivityClock(() => c.value)
    ])!;
    expect(vi.getTimerCount()).toBe(1);
    const start = clocks[0]!.value;
    vi.advanceTimersByTime(2_000);
    expect(clocks[0]!.value).toBe(start + 2_000);
    expect(clocks[1]!.value).toBe(start + 2_000);
    expect(clocks[2]!.value).toBe(start + 2_000);

    a.value = false;
    b.value = false;
    await nextTick();
    expect(vi.getTimerCount()).toBe(1);
    c.value = false;
    await nextTick();
    expect(vi.getTimerCount()).toBe(0);
    scope.stop();
  });
});
