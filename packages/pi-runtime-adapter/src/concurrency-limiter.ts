/**
 * First-come, first-served gate for async work: at most `capacity` tasks run
 * at once and the rest wait in order. `spawn_subagent` caps its child runs
 * with it; with capacity 1 it queues one run's user-input requests.
 */
export interface ConcurrencyLimiter {
  run<T>(task: () => Promise<T>): Promise<T>;
  /** Dynamically updates the max concurrent slots; in-flight work drains naturally. */
  setCapacity(next: number): void;
}

export function createConcurrencyLimiter(capacity: number): ConcurrencyLimiter {
  let limit = Math.max(1, capacity);
  let running = 0;
  const waiting: Array<() => void> = [];
  const drain = (): void => {
    while (running < limit && waiting.length > 0) {
      running += 1;
      waiting.shift()!();
    }
  };
  const release = (): void => {
    running -= 1;
    drain();
  };
  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      if (running < limit) running += 1;
      else await new Promise<void>((resolve) => waiting.push(resolve));
      try {
        return await task();
      } finally {
        release();
      }
    },
    setCapacity(next: number): void {
      limit = Math.max(1, next);
      drain();
    }
  };
}
