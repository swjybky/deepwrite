import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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
});
