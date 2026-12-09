import { runShutdownStep, type ShutdownStepEvent } from "./shutdown-step";

interface ShutdownOptions {
  flushRenderer(): Promise<void>;
  shutdownUtilities(installUpdate: boolean): Promise<void>;
  flushUsage(): Promise<unknown> | undefined;
  reportUsage(): Promise<unknown> | undefined;
  complete(installUpdate: boolean): void;
  cancel(error: unknown): void;
  onPendingRetry?(): void;
  logStep?(event: ShutdownStepEvent): void;
}

export function createGracefulShutdown(options: ShutdownOptions) {
  let pending: Promise<void> | undefined;
  let installUpdate = false;
  let cleanupStarted = false;
  function begin(
    input: { installUpdate?: boolean; retryPending?: boolean } = {}
  ): void {
    if (!cleanupStarted) installUpdate ||= input.installUpdate === true;
    if (pending) {
      if (!cleanupStarted && input.retryPending !== false)
        options.onPendingRetry?.();
      return;
    }
    pending = Promise.resolve().then(async () => {
      try {
        // The old fixed delay could expire before any renderer write started.
        // Do not stop Core until its final conversation save has acknowledged.
        await options.flushRenderer();
      } catch (error: unknown) {
        pending = undefined;
        installUpdate = false;
        options.cancel(error);
        return;
      }
      cleanupStarted = true;
      try {
        await options.shutdownUtilities(installUpdate);
      } catch {
        // Supervisor records individual child failures; still finish other cleanup.
        console.warn("DeepWrite could not observe every utility exit.");
      }
      await runShutdownStep(
        "usage.flush",
        2_000,
        options.flushUsage,
        options.logStep
      );
      await runShutdownStep(
        "usage.pending",
        2_000,
        options.reportUsage,
        options.logStep
      );
      options.complete(installUpdate);
    });
  }
  return { begin };
}
