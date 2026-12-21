import type { OfficialSyncAutoStatus } from "@deepwrite/contracts";

export const AUTO_SYNC_INTERVAL_MS = 30 * 60 * 1000;
export const AUTO_SYNC_JITTER_MAX_MS = 120 * 1000;
export const AUTO_SYNC_SETTLE_MS = 3000;
export const AUTO_SYNC_WAIT_TIMEOUT_MS = 30 * 60 * 1000;

export interface AutoSyncContext {
  enabled: boolean;
  isOfficial: boolean;
  firstSyncConfirmed: boolean;
  hasConflict: boolean;
  onlinePeerCount: number;
  localAgentRunning: boolean;
  remoteAgentRunning: boolean;
  hasPendingChanges(): Promise<boolean>;
  runAutoSync(opts?: { noPushBack?: boolean }): Promise<AutoSyncRunResult>;
}

export type AutoSyncRunResult =
  "completed" | "conflict" | "peer_busy" | "peer_offline" | "failed";

export interface AutoSyncSchedulerOptions {
  intervalMs?: number;
  jitterMaxMs?: number;
  settleMs?: number;
  waitTimeoutMs?: number;
  random?: () => number;
  now?: () => number;
  getContext(): AutoSyncContext;
}

export class OfficialAutoSyncScheduler {
  private readonly intervalMs: number;
  private readonly jitterMaxMs: number;
  private readonly settleMs: number;
  private readonly waitTimeoutMs: number;
  private readonly random: () => number;
  private readonly now: () => number;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;
  private waitTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private running = false;

  private statusState: OfficialSyncAutoStatus = {
    enabled: false,
    intervalMinutes: 30,
    state: "disabled",
    waitingAgentSide: null,
    nextRunAt: null,
    lastAutoSyncAt: null,
    lastSkipReason: null
  };

  constructor(private readonly options: AutoSyncSchedulerOptions) {
    this.intervalMs = options.intervalMs ?? AUTO_SYNC_INTERVAL_MS;
    this.jitterMaxMs = options.jitterMaxMs ?? AUTO_SYNC_JITTER_MAX_MS;
    this.settleMs = options.settleMs ?? AUTO_SYNC_SETTLE_MS;
    this.waitTimeoutMs = options.waitTimeoutMs ?? AUTO_SYNC_WAIT_TIMEOUT_MS;
    this.random = options.random ?? Math.random;
    this.now = options.now ?? Date.now;
  }

  status(): OfficialSyncAutoStatus {
    return { ...this.statusState };
  }

  start(): void {
    this.disposed = false;
    this.refreshState();
    this.scheduleNext();
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimers();
  }

  refreshState(): void {
    const ctx = this.options.getContext();
    if (!ctx.isOfficial || !ctx.enabled) {
      this.clearWaitTimers();
      this.statusState = {
        ...this.statusState,
        enabled: false,
        state: "disabled",
        waitingAgentSide: null,
        nextRunAt: null
      };
      return;
    }
    this.statusState.enabled = true;
    if (this.running) return;
    if (ctx.hasConflict) {
      this.clearWaitTimers();
      this.statusState.state = "paused_conflict";
      this.statusState.waitingAgentSide = null;
      this.statusState.lastSkipReason = "conflict-pending";
      return;
    }
    if (this.statusState.state === "waiting_agent_idle") return;
    if (ctx.onlinePeerCount < 1) {
      this.statusState.state = "waiting_peer_online";
      this.statusState.lastSkipReason = "peer-offline";
      return;
    }
    this.statusState.state = "scheduled";
  }

  private pendingNoPushBack = false;
  /** A check that arrived mid-run; the run may have read the peer's older commit. */
  private recheck: { noPushBack: boolean; force: boolean } | null = null;

  /**
   * Triggered by the 30-min timer or an incoming SYNC_NOTIFY. Resolves true only when a
   * sync actually ran to completion; `force` skips the local pending-change check.
   */
  async triggerCheck(opts?: {
    noPushBack?: boolean;
    force?: boolean;
  }): Promise<boolean> {
    if (this.disposed) return false;
    if (this.running) {
      this.recheck = {
        noPushBack: (this.recheck?.noPushBack ?? true) && !!opts?.noPushBack,
        force: (this.recheck?.force ?? false) || !!opts?.force
      };
      return false;
    }
    this.pendingNoPushBack = opts?.noPushBack ?? false;
    const ctx = this.options.getContext();
    if (!ctx.isOfficial || !ctx.enabled) {
      this.refreshState();
      return false;
    }
    if (!ctx.firstSyncConfirmed) {
      this.statusState.lastSkipReason = "first-sync-unconfirmed";
      this.scheduleNext();
      return false;
    }
    if (ctx.hasConflict) {
      this.clearWaitTimers();
      this.statusState.state = "paused_conflict";
      this.statusState.waitingAgentSide = null;
      this.statusState.lastSkipReason = "conflict-pending";
      this.scheduleNext();
      return false;
    }
    if (ctx.onlinePeerCount < 1) {
      this.clearWaitTimers();
      this.statusState.state = "waiting_peer_online";
      this.statusState.waitingAgentSide = null;
      this.statusState.lastSkipReason = "peer-offline";
      this.scheduleNext();
      return false;
    }
    if (ctx.localAgentRunning) {
      this.enterWaitingAgent("local");
      return false;
    }
    if (ctx.remoteAgentRunning) {
      this.enterWaitingAgent("remote");
      return false;
    }
    return (await this.executeIfChanged(opts?.force ?? false)) === "completed";
  }

  notifyLocalAgentIdle(): void {
    if (this.disposed || this.running) return;
    if (
      this.statusState.state !== "waiting_agent_idle" ||
      this.statusState.waitingAgentSide !== "local"
    ) {
      return;
    }
    this.scheduleSettleResume();
  }

  notifyRemoteAgentIdle(): void {
    if (this.disposed || this.running) return;
    if (
      this.statusState.state !== "waiting_agent_idle" ||
      this.statusState.waitingAgentSide !== "remote"
    ) {
      return;
    }
    this.scheduleSettleResume();
  }

  private enterWaitingAgent(side: "local" | "remote"): void {
    if (
      this.statusState.state === "waiting_agent_idle" &&
      this.statusState.waitingAgentSide === side
    ) {
      return;
    }
    this.statusState.state = "waiting_agent_idle";
    this.statusState.waitingAgentSide = side;
    this.statusState.lastSkipReason = "busy";
    if (this.waitTimeoutTimer) clearTimeout(this.waitTimeoutTimer);
    this.waitTimeoutTimer = setTimeout(() => {
      this.waitTimeoutTimer = null;
      if (this.statusState.state === "waiting_agent_idle") {
        this.statusState.waitingAgentSide = null;
        this.statusState.state = "scheduled";
        this.refreshState();
        this.scheduleNext();
      }
    }, this.waitTimeoutMs);
  }

  private scheduleSettleResume(): void {
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null;
      void this.resumeAfterAgentIdle();
    }, this.settleMs);
  }

  private async resumeAfterAgentIdle(): Promise<void> {
    if (this.disposed || this.running) return;
    const ctx = this.options.getContext();
    if (!ctx.isOfficial || !ctx.enabled || !ctx.firstSyncConfirmed) {
      this.clearWaitTimers();
      this.refreshState();
      return;
    }
    if (ctx.hasConflict) {
      this.clearWaitTimers();
      this.statusState.state = "paused_conflict";
      this.statusState.waitingAgentSide = null;
      this.statusState.lastSkipReason = "conflict-pending";
      return;
    }
    if (ctx.onlinePeerCount < 1) {
      this.clearWaitTimers();
      this.statusState.state = "waiting_peer_online";
      this.statusState.waitingAgentSide = null;
      this.statusState.lastSkipReason = "peer-offline";
      this.scheduleNext();
      return;
    }
    if (ctx.localAgentRunning) {
      this.enterWaitingAgent("local");
      return;
    }
    if (ctx.remoteAgentRunning) {
      this.enterWaitingAgent("remote");
      return;
    }
    this.clearWaitTimers();
    await this.executeIfChanged();
  }

  private async executeIfChanged(
    force = false
  ): Promise<AutoSyncRunResult | "no_changes"> {
    const ctx = this.options.getContext();
    const changed = force || (await ctx.hasPendingChanges());
    if (!changed) {
      this.statusState.lastSkipReason = "no-changes";
      this.statusState.waitingAgentSide = null;
      this.statusState.state = "scheduled";
      this.scheduleNext();
      return "no_changes";
    }
    this.running = true;
    this.statusState.state = "running";
    this.statusState.waitingAgentSide = null;
    const noPushBack = this.pendingNoPushBack;
    this.pendingNoPushBack = false;
    let waiting = false;
    try {
      const result = await ctx.runAutoSync(
        noPushBack ? { noPushBack: true } : undefined
      );
      if (result === "completed") {
        this.statusState.lastAutoSyncAt = new Date(this.now()).toISOString();
        this.statusState.lastSkipReason = null;
        this.statusState.state = "scheduled";
      } else if (result === "conflict") {
        this.statusState.state = "paused_conflict";
        this.statusState.lastSkipReason = "conflict-pending";
      } else if (result === "peer_busy") {
        waiting = true;
        this.enterWaitingAgent("remote");
      } else if (result === "peer_offline") {
        this.statusState.state = "waiting_peer_online";
        this.statusState.lastSkipReason = "peer-offline";
      } else {
        this.statusState.state = "scheduled";
        this.statusState.lastSkipReason = "failed";
      }
      return result;
    } finally {
      this.running = false;
      const recheck = this.recheck;
      this.recheck = null;
      if (recheck && !waiting && this.statusState.state === "scheduled") {
        void this.triggerCheck(recheck);
      } else if (!waiting) {
        this.scheduleNext();
      }
    }
  }

  private scheduleNext(): void {
    if (this.disposed) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const ctx = this.options.getContext();
    if (!ctx.isOfficial || !ctx.enabled) {
      this.statusState.nextRunAt = null;
      return;
    }
    const jitter = Math.floor(
      Math.max(0, Math.min(1, this.random())) * this.jitterMaxMs
    );
    const delay = this.intervalMs + jitter;
    this.statusState.nextRunAt = new Date(this.now() + delay).toISOString();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.triggerCheck();
    }, delay);
  }

  private clearWaitTimers(): void {
    if (this.settleTimer) {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
    if (this.waitTimeoutTimer) {
      clearTimeout(this.waitTimeoutTimer);
      this.waitTimeoutTimer = null;
    }
  }

  private clearTimers(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.clearWaitTimers();
  }
}
