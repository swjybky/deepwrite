export interface ShutdownStepEvent {
  step: string;
  outcome: "started" | "completed" | "timed_out" | "failed";
  elapsedMs: number;
}

/** Each optional cleanup gets its own budget. A timed-out cleanup cannot
 * prevent unrelated cleanup, or reject later without a consumer. */
export async function runShutdownStep(
  step: string,
  budgetMs: number,
  run: (signal: AbortSignal) => Promise<unknown> | unknown,
  log?: (event: ShutdownStepEvent) => void
): Promise<void> {
  const startedAt = Date.now();
  const record = (outcome: ShutdownStepEvent["outcome"]) =>
    log?.({ step, outcome, elapsedMs: Date.now() - startedAt });
  const controller = new AbortController();
  record("started");
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<"timed_out">((resolve) => {
    timer = setTimeout(() => {
      resolve("timed_out");
      controller.abort();
    }, budgetMs);
  });
  const operation = (async () => {
    try {
      await run(controller.signal);
      return "completed" as const;
    } catch {
      return "failed" as const;
    }
  })();
  const outcome = await Promise.race([operation, timeout]);
  clearTimeout(timer);
  record(outcome);
}
