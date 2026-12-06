interface CloseWindow {
  isDestroyed(): boolean;
  close(): void;
  on(
    event: "close",
    listener: (event: { preventDefault(): void }) => void
  ): unknown;
  once(event: "closed", listener: () => void): unknown;
  off(event: "closed", listener: () => void): unknown;
  webContents: {
    once(event: "will-prevent-unload", listener: () => void): unknown;
    off(event: "will-prevent-unload", listener: () => void): unknown;
  };
}

export class WindowCloseVetoed extends Error {
  constructor(readonly reason: "vetoed" | "timeout") {
    super("The window prevented closing after saving.");
  }
}

export function guardConversationWindowClose(
  window: CloseWindow,
  options: {
    skip(): boolean;
    flush(): Promise<void>;
    onError(error: unknown): void;
    closeTimeoutMs?: number;
    log?(event: string, details: { elapsedMs: number; reason?: string }): void;
  }
) {
  let pending: Promise<void> | undefined;
  // Authorize exactly one native close on this window, after its flush.
  let authorized = false;

  async function closeAfterSave(alreadyFlushed: boolean): Promise<void> {
    if (!alreadyFlushed) await options.flush();
    if (window.isDestroyed()) return;

    await new Promise<void>((resolve, reject) => {
      const started = Date.now();
      function log(event: string, reason?: string): void {
        options.log?.(event, {
          elapsedMs: Date.now() - started,
          ...(reason ? { reason } : {})
        });
      }
      const contents = window.webContents;
      const finish = (error?: Error) => {
        authorized = false;
        clearTimeout(timer);
        window.off("closed", closed);
        if (!window.isDestroyed()) contents.off("will-prevent-unload", vetoed);
        if (error) {
          log(
            "window.close.cancelled",
            error instanceof WindowCloseVetoed ? error.reason : "failed"
          );
          reject(error);
        } else {
          log("window.closed");
          resolve();
        }
      };
      const closed = () => finish();
      const vetoed = () => finish(new WindowCloseVetoed("vetoed"));
      const timer = setTimeout(
        () => finish(new WindowCloseVetoed("timeout")),
        options.closeTimeoutMs ?? 10_000
      );
      window.once("closed", closed);
      contents.once("will-prevent-unload", vetoed);
      authorized = true;
      log("window.close.authorized");
      try {
        window.close();
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  function request(alreadyFlushed = false): Promise<void> {
    if (window.isDestroyed()) return Promise.resolve();
    if (pending) return pending;
    pending = Promise.resolve()
      .then(() => closeAfterSave(alreadyFlushed))
      .finally(() => {
        pending = undefined;
      });
    return pending;
  }

  window.on("close", (event) => {
    if (authorized) {
      authorized = false;
      return;
    }
    if (options.skip()) return;
    event.preventDefault();
    if (pending) return;
    void request().catch(options.onError);
  });

  return { request };
}
