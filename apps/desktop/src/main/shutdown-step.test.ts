import { afterEach, describe, expect, it, vi } from "vitest";
import { runShutdownStep } from "./shutdown-step";

afterEach(() => vi.useRealTimers());

describe("shutdown cleanup budgets", () => {
  it("times out a stalled step, aborts its work and leaves another step independent", async () => {
    vi.useFakeTimers();
    const log = vi.fn();
    const fast = vi.fn();
    const abort = vi.fn();
    const stalled = runShutdownStep(
      "stalled",
      100,
      async (signal) => {
        signal.addEventListener("abort", abort);
        await new Promise<void>(() => undefined);
      },
      log
    );
    const independent = runShutdownStep("fast", 1_000, fast, log);
    await independent;
    expect(fast).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith({
      step: "fast",
      outcome: "completed",
      elapsedMs: 0
    });
    await vi.advanceTimersByTimeAsync(100);
    await stalled;
    expect(abort).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith({
      step: "stalled",
      outcome: "timed_out",
      elapsedMs: 100
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("isolates rejected work", async () => {
    const log = vi.fn();
    await runShutdownStep(
      "failed",
      100,
      () => Promise.reject(new Error("failure")),
      log
    );
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ step: "failed", outcome: "failed" })
    );
  });
});
