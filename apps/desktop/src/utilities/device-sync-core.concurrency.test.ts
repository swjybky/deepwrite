import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { withCommandDeadline } from "./command-deadline";
import { createEnvelope, type CommandEnvelope } from "@deepwrite/contracts";
import { withDeviceSyncCommands } from "./device-sync-core";

function readCommand(id: string): CommandEnvelope {
  return createEnvelope(
    "long.readDocument",
    { bookId: "book_1", fileId: "chapter_1" },
    { id }
  ) as CommandEnvelope;
}

function syncValidateCommand(id: string): CommandEnvelope {
  return createEnvelope(
    "deviceSync.workspace",
    { operation: "inspect-initialization" },
    { id }
  ) as CommandEnvelope;
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

describe("withDeviceSyncCommands concurrency and barrier", () => {
  it("runs ordinary Core commands concurrently after startup recovery", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dw-sync-core-conc-"));
    try {
      let inFlight = 0;
      let maxInFlight = 0;
      const wrapped = withDeviceSyncCommands(
        dir,
        async () => {
          throw new Error("unused");
        },
        {} as never,
        async (command) => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 25));
          inFlight -= 1;
          return {
            status: "accepted",
            requestId: command.id,
            payload: { ok: true }
          };
        }
      );

      // First command settles startup recovery.
      expect((await wrapped(readCommand("warmup"))).status).toBe("accepted");

      const results = await Promise.all([
        wrapped(readCommand("r1")),
        wrapped(readCommand("r2")),
        wrapped(readCommand("r3")),
        wrapped(readCommand("r4"))
      ]);
      expect(results.every((item) => item.status === "accepted")).toBe(true);
      expect(maxInFlight).toBeGreaterThanOrEqual(4);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("drains active ordinary commands before running an exclusive deviceSync.workspace command and holds new reads until it finishes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dw-sync-core-barrier-"));
    try {
      const timeline: string[] = [];
      let releaseFirstRead!: () => void;
      const firstReadGate = new Promise<void>((resolve) => {
        releaseFirstRead = resolve;
      });
      const wrapped = withDeviceSyncCommands(
        dir,
        async () => {
          throw new Error("unused");
        },
        {} as never,
        async (command) => {
          timeline.push(`start:${command.id}`);
          if (command.id === "read_before") {
            await firstReadGate;
          }
          timeline.push(`end:${command.id}`);
          return {
            status: "accepted",
            requestId: command.id,
            payload: { ok: true }
          };
        }
      );

      expect((await wrapped(readCommand("warmup"))).status).toBe("accepted");
      timeline.length = 0;

      const beforePromise = wrapped(readCommand("read_before"));
      await Promise.resolve();
      const syncPromise = wrapped(syncValidateCommand("sync_op")).then(
        (res) => {
          timeline.push("done:sync_op");
          return res;
        }
      );
      await Promise.resolve();
      const afterPromise = wrapped(readCommand("read_after"));

      await new Promise((resolve) => setTimeout(resolve, 15));
      expect(timeline).toEqual(["start:read_before"]);

      releaseFirstRead();
      const [beforeRes, syncRes, afterRes] = await Promise.all([
        beforePromise,
        syncPromise,
        afterPromise
      ]);
      expect(beforeRes.status).toBe("accepted");
      expect(syncRes.status).toBe("accepted");
      expect(afterRes.status).toBe("accepted");
      expect(timeline.indexOf("end:read_before")).toBeLessThan(
        timeline.indexOf("done:sync_op")
      );
      expect(timeline.indexOf("done:sync_op")).toBeLessThan(
        timeline.indexOf("start:read_after")
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("expires ordinary commands queued behind an exclusive without changing its ordering", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dw-sync-core-deadline-"));
    const hold = deferred();
    const started = deferred();
    const timeline: string[] = [];
    const wrapped = withDeviceSyncCommands(
      dir,
      async () => {
        throw new Error("unused");
      },
      {} as never,
      async (command) => {
        timeline.push(command.id);
        if (command.id === "active") {
          started.resolve();
          await hold.promise;
        }
        return { status: "accepted", requestId: command.id, payload: {} };
      }
    );
    try {
      await wrapped(readCommand("warmup"));
      const active = wrapped(readCommand("active"));
      await started.promise;
      const exclusive = wrapped(syncValidateCommand("exclusive"));
      vi.useFakeTimers();
      const expired = withCommandDeadline(Date.now() + 50, () =>
        wrapped(readCommand("stale_save"))
      );
      await vi.advanceTimersByTimeAsync(50);
      await expect(expired).resolves.toMatchObject({
        status: "rejected",
        error: { code: "utility.command_timeout" }
      });
      expect(timeline).not.toContain("stale_save");
      vi.useRealTimers();
      hold.resolve();
      await expect(active).resolves.toMatchObject({ status: "accepted" });
      await expect(exclusive).resolves.toMatchObject({ status: "accepted" });
      await expect(wrapped(readCommand("next_save"))).resolves.toMatchObject({
        status: "accepted"
      });
      expect(timeline).toContain("next_save");
    } finally {
      vi.useRealTimers();
      hold.resolve();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("cancelling a queued exclusive immediately admits ordinary waiters without interrupting active commands", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dw-sync-core-cancel-exclusive-"));
    const hold = deferred();
    const started = deferred();
    const timeline: string[] = [];
    const wrapped = withDeviceSyncCommands(
      dir,
      async () => {
        throw new Error("unused");
      },
      {} as never,
      async (command) => {
        timeline.push("start:" + command.id);
        if (command.id === "active") {
          started.resolve();
          await hold.promise;
        }
        timeline.push("end:" + command.id);
        return { status: "accepted", requestId: command.id, payload: {} };
      }
    );
    try {
      await wrapped(readCommand("warmup"));
      const active = wrapped(readCommand("active"));
      await started.promise;
      vi.useFakeTimers();
      const exclusive = withCommandDeadline(Date.now() + 50, () =>
        wrapped(syncValidateCommand("cancelled_exclusive"))
      );
      const next = wrapped(readCommand("next_save"));
      await vi.advanceTimersByTimeAsync(0);
      expect(timeline).not.toContain("start:next_save");
      await vi.advanceTimersByTimeAsync(50);
      await expect(exclusive).resolves.toMatchObject({
        status: "rejected",
        error: { code: "utility.command_timeout" }
      });
      await expect(next).resolves.toMatchObject({ status: "accepted" });
      expect(timeline).toContain("end:next_save");
      expect(timeline).not.toContain("end:active");
      hold.resolve();
      await active;
      expect(timeline).toContain("end:active");
    } finally {
      vi.useRealTimers();
      hold.resolve();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("shutdown cancels all ungranted ordinary and exclusive waiters, while granted work drains", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dw-sync-core-shutdown-"));
    const hold = deferred();
    const started = deferred();
    const shutdown = new AbortController();
    const timeline: string[] = [];
    const wrapped = withDeviceSyncCommands(
      dir,
      async () => {
        throw new Error("unused");
      },
      {} as never,
      async (command) => {
        timeline.push("start:" + command.id);
        if (command.id === "active") {
          started.resolve();
          await hold.promise;
        }
        timeline.push("end:" + command.id);
        return { status: "accepted", requestId: command.id, payload: {} };
      },
      shutdown.signal
    );
    try {
      await wrapped(readCommand("warmup"));
      const active = wrapped(readCommand("active"));
      await started.promise;
      const exclusive = wrapped(syncValidateCommand("exclusive"));
      const ordinary = wrapped(readCommand("ordinary"));
      shutdown.abort();
      for (const result of await Promise.all([exclusive, ordinary])) {
        expect(result).toMatchObject({
          status: "rejected",
          error: { code: "utility.shutting_down" }
        });
      }
      expect(timeline).not.toContain("start:ordinary");
      expect(timeline).not.toContain("end:active");
      hold.resolve();
      await expect(active).resolves.toMatchObject({ status: "accepted" });
      expect(timeline).toContain("end:active");
      await expect(wrapped(readCommand("late"))).resolves.toMatchObject({
        status: "rejected",
        error: { code: "utility.shutting_down" }
      });
    } finally {
      hold.resolve();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
