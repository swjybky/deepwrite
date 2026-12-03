import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStorageMaintenanceScheduler } from "./maintenance-scheduler";

describe("createStorageMaintenanceScheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("performs zero wakeups when idle with an empty chunk queue", () => {
    const collect = vi.fn(() => 0);
    const checkpoint = vi.fn();
    const scheduler = createStorageMaintenanceScheduler({
      canRun: () => true,
      hasQueuedChunks: () => false,
      collectUnreferencedChunks: collect,
      checkpoint
    });

    scheduler.scheduleChunkCollection();
    vi.advanceTimersByTime(60_000);

    expect(collect).not.toHaveBeenCalled();
    expect(checkpoint).not.toHaveBeenCalled();
    scheduler.stop();
  });

  it("drains queued chunks in bounded batches and stops once empty", () => {
    let remaining = 300;
    const collect = vi.fn((limit: number) => {
      const taken = Math.min(limit, remaining);
      remaining -= taken;
      return taken;
    });
    const checkpoint = vi.fn();
    const scheduler = createStorageMaintenanceScheduler(
      {
        canRun: () => true,
        hasQueuedChunks: () => remaining > 0,
        collectUnreferencedChunks: collect,
        checkpoint
      },
      { chunkBatchSize: 128, chunkDelayMs: 1_000, checkpointDelayMs: 30_000 }
    );

    scheduler.onWriteCompleted();
    vi.advanceTimersByTime(1_000);
    expect(collect).toHaveBeenCalledTimes(1);
    expect(remaining).toBe(172);

    vi.advanceTimersByTime(2_000);
    expect(collect).toHaveBeenCalledTimes(3);
    expect(remaining).toBe(0);

    // Once drained, advancing another minute causes zero further collection calls.
    vi.advanceTimersByTime(60_000);
    expect(collect).toHaveBeenCalledTimes(3);
    expect(checkpoint).toHaveBeenCalledTimes(1);

    // No further checkpoints while idle.
    vi.advanceTimersByTime(120_000);
    expect(checkpoint).toHaveBeenCalledTimes(1);
    scheduler.stop();
  });

  it("pauses while blocked and resumes on reopen, and cancels pending timers on stop", () => {
    let blocked = true;
    let remaining = 10;
    const collect = vi.fn((limit: number) => {
      const taken = Math.min(limit, remaining);
      remaining -= taken;
      return taken;
    });
    const checkpoint = vi.fn();
    const scheduler = createStorageMaintenanceScheduler({
      canRun: () => !blocked,
      hasQueuedChunks: () => remaining > 0,
      collectUnreferencedChunks: collect,
      checkpoint
    });

    scheduler.onWriteCompleted();
    vi.advanceTimersByTime(60_000);
    expect(collect).not.toHaveBeenCalled();
    expect(checkpoint).not.toHaveBeenCalled();

    blocked = false;
    scheduler.onReopened();
    vi.advanceTimersByTime(1_000);
    expect(collect).toHaveBeenCalledTimes(1);
    expect(remaining).toBe(0);

    scheduler.stop();
    vi.advanceTimersByTime(60_000);
    expect(checkpoint).not.toHaveBeenCalled();
  });
});
