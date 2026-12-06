import { afterEach, describe, expect, it, vi } from "vitest";
import { withCommandDeadline } from "./command-deadline";
import { createLongProjectStoreContext } from "./long-project-store/store-context";

afterEach(() => vi.useRealTimers());

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

describe("utility command deadlines", () => {
  it("cancels queued long-project work without releasing its active predecessor", async () => {
    vi.useFakeTimers();
    const context = createLongProjectStoreContext();
    const hold = deferred();
    const started = deferred();
    const first = context.runExclusive("project", async () => {
      started.resolve();
      await hold.promise;
    });
    await started.promise;
    const staleWrite = vi.fn(async () => undefined);
    const nextWrite = vi.fn(async () => undefined);

    const timedOut = withCommandDeadline(Date.now() + 50, () =>
      context.runExclusive("project", staleWrite)
    );
    const rejected = expect(timedOut).rejects.toMatchObject({
      code: "command_timeout"
    });
    await vi.advanceTimersByTimeAsync(50);
    await rejected;

    const next = context.runExclusive("project", nextWrite);
    await vi.advanceTimersByTimeAsync(0);
    expect(staleWrite).not.toHaveBeenCalled();
    expect(nextWrite).not.toHaveBeenCalled();

    hold.resolve();
    await Promise.all([first, next]);
    expect(nextWrite).toHaveBeenCalledOnce();
  });

  it("does not interrupt a write already executing when its caller deadline expires", async () => {
    vi.useFakeTimers();
    const context = createLongProjectStoreContext();
    const hold = deferred();
    const started = deferred();
    const completion = vi.fn();
    const write = withCommandDeadline(Date.now() + 10, () =>
      context.runExclusive("project", async () => {
        started.resolve();
        await hold.promise;
        completion();
      })
    );
    await started.promise;
    await vi.advanceTimersByTimeAsync(10);
    expect(completion).not.toHaveBeenCalled();
    hold.resolve();
    await write;
    expect(completion).toHaveBeenCalledOnce();
  });
});
