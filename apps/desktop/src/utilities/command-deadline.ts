import { AsyncLocalStorage } from "node:async_hooks";

interface CommandDeadline {
  expiresAt: number;
  signal: AbortSignal;
}

const context = new AsyncLocalStorage<CommandDeadline>();

export function currentCommandDeadline(): CommandDeadline | undefined {
  return context.getStore();
}

export async function withCommandDeadline<T>(
  expiresAt: number | undefined,
  task: () => Promise<T>
): Promise<T> {
  if (expiresAt === undefined) return task();
  const controller = new AbortController();
  const abort = () =>
    controller.abort(
      Object.assign(new Error("Utility command deadline expired."), {
        code: "command_timeout"
      })
    );
  const remaining = expiresAt - Date.now();
  if (remaining <= 0) abort();
  const timer = remaining > 0 ? setTimeout(abort, remaining) : undefined;
  timer?.unref();
  try {
    return await context.run({ expiresAt, signal: controller.signal }, task);
  } finally {
    clearTimeout(timer);
  }
}

/** Cancel waiting, not the operation holding the lock or writing durable data. */
export async function waitForCommand<T>(pending: Promise<T>): Promise<T> {
  const signal = currentCommandDeadline()?.signal;
  if (!signal) return pending;
  let abort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([pending, cancelled]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}
