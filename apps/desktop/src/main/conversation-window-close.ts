interface CloseWindow {
  isDestroyed(): boolean;
  close(): void;
  destroy(): void;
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
  constructor(readonly reason: "vetoed" | "timeout" | "navigated") {
    super("The window prevented closing after saving.");
  }
}

export function guardConversationWindowClose(
  window: CloseWindow,
  options: {
    skip(): boolean;
    flush(): Promise<void>;
    onError(error: unknown): void;
    canForceClose?(error: unknown): boolean;
    confirmForceClose?(
      kind: "pending" | "unresponsive",
      signal: AbortSignal
    ): Promise<boolean>;
    closeTimeoutMs?: number;
    log?(event: string, details: { elapsedMs: number; reason?: string }): void;
  }
) {
  let pending:
    | {
        promise: Promise<void>;
        retry(): void;
        dismissPrompt(): void;
        navigated(): void;
      }
    | undefined;
  // Authorize exactly one native close on this window, after its flush.
  let authorized = false;

  async function closeAfterSave(
    alreadyFlushed: boolean,
    document: AbortSignal
  ): Promise<void> {
    if (window.isDestroyed() || document.aborted) return;
    if (!alreadyFlushed) await options.flush();
    if (window.isDestroyed() || document.aborted) return;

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
        document.removeEventListener("abort", navigated);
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
      const navigated = () => finish(new WindowCloseVetoed("navigated"));
      const timer = setTimeout(
        () => finish(new WindowCloseVetoed("timeout")),
        options.closeTimeoutMs ?? 10_000
      );
      window.once("closed", closed);
      document.addEventListener("abort", navigated, { once: true });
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
    if (pending) return pending.promise;
    const document = new AbortController();
    let prompt:
      { controller: AbortController; result: Promise<boolean> } | undefined;
    async function ask(kind: "pending" | "unresponsive"): Promise<boolean> {
      if (prompt) {
        if (!prompt.controller.signal.aborted) return prompt.result;
        const previous = prompt;
        await previous.result.catch(() => false);
        if (prompt && !prompt.controller.signal.aborted) return prompt.result;
      }
      if (
        !options.confirmForceClose ||
        window.isDestroyed() ||
        document.signal.aborted
      ) {
        return false;
      }
      const controller = new AbortController();
      const entry: { controller: AbortController; result: Promise<boolean> } = {
        controller,
        result: Promise.resolve(false)
      };
      entry.result = options
        .confirmForceClose(kind, controller.signal)
        .then((confirmed) => {
          if (!confirmed || controller.signal.aborted || window.isDestroyed())
            return false;
          forceDestroy();
          return true;
        })
        .finally(() => {
          if (prompt === entry) prompt = undefined;
        });
      prompt = entry;
      return entry.result;
    }
    let closed!: () => void;
    let navigated!: () => void;
    const windowChanged = new Promise<void>((resolve, reject) => {
      closed = resolve;
      navigated = () => {
        reject(new WindowCloseVetoed("navigated"));
        document.abort();
        prompt?.controller.abort();
      };
    });
    window.once("closed", closed);
    const saving = Promise.resolve()
      .then(() => closeAfterSave(alreadyFlushed, document.signal))
      .catch(async (error: unknown) => {
        if (window.isDestroyed() || document.signal.aborted) return;
        if (options.canForceClose?.(error) && (await ask("unresponsive")))
          return;
        throw error;
      });
    // A confirmed destruction must release app quit even if a Main-side write is still blocked.
    const promise = Promise.race([saving, windowChanged]).finally(() => {
      window.off("closed", closed);
      prompt?.controller.abort();
      pending = undefined;
    });
    pending = {
      promise,
      navigated,
      retry: () => {
        void ask("pending").catch(options.onError);
      },
      dismissPrompt: () => prompt?.controller.abort()
    };
    return promise;
  }

  function forceDestroy(): void {
    if (window.isDestroyed()) return;
    authorized = false;
    options.log?.("window.close.forced", { elapsedMs: 0 });
    window.destroy();
  }

  window.on("close", (event) => {
    if (authorized) {
      authorized = false;
      return;
    }
    if (options.skip()) return;
    event.preventDefault();
    if (pending) {
      pending.retry();
      return;
    }
    void request().catch(options.onError);
  });

  return {
    request,
    forceDestroy,
    retry: () => pending?.retry(),
    navigated: () => pending?.navigated(),
    dismissPrompt: () => pending?.dismissPrompt()
  };
}
