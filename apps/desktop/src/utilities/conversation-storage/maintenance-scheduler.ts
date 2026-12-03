export interface StorageMaintenanceHost {
  canRun(): boolean;
  hasQueuedChunks(): boolean;
  collectUnreferencedChunks(limit: number): number;
  checkpoint(): void;
}

export interface StorageMaintenanceOptions {
  chunkBatchSize?: number;
  chunkDelayMs?: number;
  checkpointDelayMs?: number;
}

/**
 * Schedules chunk garbage collection and WAL checkpoints only after work has
 * actually been enqueued or written, leaving the worker completely idle when
 * there are no queued chunks or pending WAL writes.
 */
export function createStorageMaintenanceScheduler(
  host: StorageMaintenanceHost,
  options: StorageMaintenanceOptions = {}
) {
  const chunkBatchSize = options.chunkBatchSize ?? 128;
  const chunkDelayMs = options.chunkDelayMs ?? 1_000;
  const checkpointDelayMs = options.checkpointDelayMs ?? 30_000;

  let closed = false;
  let chunkTimer: ReturnType<typeof setTimeout> | undefined;
  let checkpointTimer: ReturnType<typeof setTimeout> | undefined;
  let checkpointDirty = false;

  function armChunkTimer(): void {
    if (closed || chunkTimer !== undefined) return;
    chunkTimer = setTimeout(() => {
      chunkTimer = undefined;
      if (closed || !host.canRun()) return;
      try {
        host.collectUnreferencedChunks(chunkBatchSize);
      } catch {
        /* A later write reports actionable storage errors. */
        return;
      }
      scheduleChunkCollection();
    }, chunkDelayMs);
    chunkTimer.unref?.();
  }

  function scheduleChunkCollection(): void {
    if (closed || chunkTimer !== undefined || !host.canRun()) return;
    try {
      if (host.hasQueuedChunks()) {
        armChunkTimer();
      }
    } catch {
      /* Retry when a subsequent write or reopen occurs. */
    }
  }

  function scheduleCheckpoint(): void {
    if (closed) return;
    checkpointDirty = true;
    if (checkpointTimer !== undefined || !host.canRun()) return;
    checkpointTimer = setTimeout(() => {
      checkpointTimer = undefined;
      if (closed || !checkpointDirty || !host.canRun()) return;
      checkpointDirty = false;
      try {
        host.checkpoint();
      } catch {
        checkpointDirty = true;
      }
    }, checkpointDelayMs);
    checkpointTimer.unref?.();
  }

  function onWriteCompleted(): void {
    scheduleChunkCollection();
    scheduleCheckpoint();
  }

  function onReopened(): void {
    scheduleChunkCollection();
    if (checkpointDirty) scheduleCheckpoint();
  }

  function stop(): void {
    closed = true;
    if (chunkTimer !== undefined) {
      clearTimeout(chunkTimer);
      chunkTimer = undefined;
    }
    if (checkpointTimer !== undefined) {
      clearTimeout(checkpointTimer);
      checkpointTimer = undefined;
    }
  }

  return {
    scheduleChunkCollection,
    scheduleCheckpoint,
    onWriteCompleted,
    onReopened,
    stop
  };
}
