import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTO_SYNC_INTERVAL_MS,
  AUTO_SYNC_LAUNCH_MS,
  AUTO_SYNC_PAUSE_MS,
  OfficialAutoSyncScheduler
} from "./official-auto-sync";

describe("OfficialAutoSyncScheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("looks for changes after launch, again after writing pauses, and every 30 minutes", async () => {
    const runAutoSync = vi.fn(async () => "completed" as const);
    const scheduler = new OfficialAutoSyncScheduler({
      random: () => 0,
      getContext: () =>
        context({ hasPendingChanges: async () => true, runAutoSync })
    });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(AUTO_SYNC_LAUNCH_MS);
    expect(runAutoSync).toHaveBeenCalledTimes(1);

    // Every save pushes the moment back; only the pause counts.
    for (let index = 0; index < 5; index++) {
      scheduler.notifyLocalChange();
      await vi.advanceTimersByTimeAsync(AUTO_SYNC_PAUSE_MS / 2);
    }
    expect(runAutoSync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(AUTO_SYNC_PAUSE_MS / 2);
    expect(runAutoSync).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL_MS);
    expect(runAutoSync).toHaveBeenCalledTimes(3);
    scheduler.dispose();
  });

  it("sends what is still waiting when the app closes, and only then", async () => {
    const runAutoSync = vi.fn(async () => "completed" as const);
    let enabled = true;
    const scheduler = new OfficialAutoSyncScheduler({
      getContext: () => context({ enabled, runAutoSync })
    });
    await scheduler.flush();
    expect(runAutoSync).not.toHaveBeenCalled();
    scheduler.notifyLocalChange();
    enabled = false;
    await scheduler.flush();
    expect(runAutoSync).not.toHaveBeenCalled();
    enabled = true;
    await scheduler.flush();
    expect(runAutoSync).toHaveBeenCalledWith({ noPushBack: true });
    scheduler.dispose();
  });

  it("runs once more after the current run when a peer notifies mid-run", async () => {
    let release!: () => void;
    const runAutoSync = vi
      .fn<(opts?: { noPushBack?: boolean }) => Promise<"completed">>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = () => resolve("completed");
          })
      )
      .mockResolvedValue("completed");
    const scheduler = new OfficialAutoSyncScheduler({
      random: () => 0,
      getContext: () => ({
        enabled: true,
        firstSyncConfirmed: true,
        localAgentRunning: false,
        remoteAgentRunning: false,
        hasPendingChanges: async () => false,
        runAutoSync
      })
    });
    const first = scheduler.triggerCheck({ force: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(
      await scheduler.triggerCheck({ noPushBack: true, force: true })
    ).toBe(false);
    release();
    await first;
    await vi.advanceTimersByTimeAsync(0);
    expect(runAutoSync).toHaveBeenCalledTimes(2);
    expect(runAutoSync).toHaveBeenLastCalledWith({ noPushBack: true });
    scheduler.dispose();
  });

  it("waits for local agent to finish and resumes after 3s settle debounce", async () => {
    let localBusy = true;
    const runAutoSync = vi.fn(async () => "completed" as const);
    const scheduler = new OfficialAutoSyncScheduler({
      random: () => 0,
      settleMs: 3000,
      getContext: () => ({
        enabled: true,
        firstSyncConfirmed: true,
        localAgentRunning: localBusy,
        remoteAgentRunning: false,
        hasPendingChanges: async () => true,
        runAutoSync
      })
    });
    scheduler.start();
    await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL_MS);
    expect(runAutoSync).not.toHaveBeenCalled();
    expect(scheduler.status().state).toBe("waiting_agent_idle");
    expect(scheduler.status().waitingAgentSide).toBe("local");

    // Agent finishes -> must wait 3s settle window before syncing.
    localBusy = false;
    scheduler.notifyLocalAgentIdle();
    await vi.advanceTimersByTimeAsync(2500);
    expect(runAutoSync).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(600);
    expect(runAutoSync).toHaveBeenCalledTimes(1);
    expect(scheduler.status().state).toBe("scheduled");
    expect(scheduler.status().lastAutoSyncAt).not.toBeNull();
    scheduler.dispose();
  });

  it("waits for remote agent idle", async () => {
    let remoteBusy = true;
    const runAutoSync = vi.fn(async () => "completed" as const);
    const scheduler = new OfficialAutoSyncScheduler({
      random: () => 0,
      settleMs: 1000,
      getContext: () => ({
        enabled: true,
        firstSyncConfirmed: true,
        localAgentRunning: false,
        remoteAgentRunning: remoteBusy,
        hasPendingChanges: async () => true,
        runAutoSync
      })
    });
    scheduler.start();
    await scheduler.triggerCheck();
    expect(scheduler.status().state).toBe("waiting_agent_idle");
    expect(scheduler.status().waitingAgentSide).toBe("remote");

    remoteBusy = false;
    scheduler.notifyRemoteAgentIdle();
    await vi.advanceTimersByTimeAsync(1100);
    expect(runAutoSync).toHaveBeenCalledTimes(1);
    expect(scheduler.status().state).toBe("scheduled");
    scheduler.dispose();
  });

  function context(overrides: Record<string, unknown> = {}) {
    return {
      enabled: true,
      firstSyncConfirmed: true,
      localAgentRunning: false,
      remoteAgentRunning: false,
      hasPendingChanges: async () => false,
      runAutoSync: vi.fn(async () => "completed" as const),
      ...overrides
    };
  }

  it("reports a pull only when a sync really completed, and force skips the change check", async () => {
    let remoteBusy = true;
    const runAutoSync = vi.fn(async () => "completed" as const);
    const scheduler = new OfficialAutoSyncScheduler({
      random: () => 0,
      getContext: () => context({ remoteAgentRunning: remoteBusy, runAutoSync })
    });
    expect(await scheduler.triggerCheck({ force: true })).toBe(false);
    expect(runAutoSync).not.toHaveBeenCalled();

    remoteBusy = false;
    const idle = new OfficialAutoSyncScheduler({
      random: () => 0,
      getContext: () => context({ runAutoSync })
    });
    expect(await idle.triggerCheck()).toBe(false);
    expect(idle.status().lastSkipReason).toBe("no-changes");
    expect(await idle.triggerCheck({ force: true, noPushBack: true })).toBe(
      true
    );
    expect(runAutoSync).toHaveBeenCalledWith({ noPushBack: true });
    scheduler.dispose();
    idle.dispose();
  });

  it("leaves the agent wait state after the wait timeout", async () => {
    const scheduler = new OfficialAutoSyncScheduler({
      random: () => 0,
      waitTimeoutMs: 1000,
      getContext: () => context({ localAgentRunning: true })
    });
    scheduler.start();
    await scheduler.triggerCheck();
    expect(scheduler.status().state).toBe("waiting_agent_idle");
    await vi.advanceTimersByTimeAsync(1100);
    expect(scheduler.status().state).toBe("scheduled");
    expect(scheduler.status().waitingAgentSide).toBeNull();
    scheduler.dispose();
  });

  it("marks a failed run as failed instead of waiting for the peer", async () => {
    const scheduler = new OfficialAutoSyncScheduler({
      random: () => 0,
      getContext: () =>
        context({
          hasPendingChanges: async () => true,
          runAutoSync: vi.fn(async () => "failed" as const)
        })
    });
    expect(await scheduler.triggerCheck()).toBe(false);
    expect(scheduler.status().state).toBe("scheduled");
    expect(scheduler.status().lastSkipReason).toBe("failed");
    scheduler.dispose();
  });
});
