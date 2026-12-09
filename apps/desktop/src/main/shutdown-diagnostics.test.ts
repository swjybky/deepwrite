import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createShutdownDiagnostics } from "./shutdown-diagnostics";
import { createStartupLog } from "./startup-log";

it("correlates save, reentry, veto, worker exit and will-quit without logging document data", () => {
  const directory = mkdtempSync(join(tmpdir(), "deepwrite-quit-log-"));
  const consoleInfo = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    const log = createStartupLog(directory);
    let now = 100;
    const createId = vi
      .fn()
      .mockReturnValueOnce("quit1")
      .mockReturnValueOnce("quit2");
    const diagnostics = createShutdownDiagnostics(log, () => now, createId);
    diagnostics.begin("native-quit", 9);
    diagnostics.write("renderer.flush.requested", {
      senderId: 4,
      requestId: "save1"
    });
    now += 20;
    diagnostics.begin("tray", 10);
    diagnostics.cancel("vetoed");

    diagnostics.begin("tray", 9);
    diagnostics.write("window.closed");
    diagnostics.write("utility", {
      worker: "core",
      workerPid: 123,
      requestId: "stop1",
      phase: "exit",
      exitCode: 0,
      ...{ content: "private manuscript", reason: "private manuscript" }
    });
    now += 30;
    diagnostics.write("will-quit");
    const raw = readFileSync(log.path, "utf8");
    const records = raw
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(records.map((record) => record.roundId)).toEqual([
      "quit1",
      "quit1",
      "quit1",
      "quit1",
      "quit2",
      "quit2",
      "quit2",
      "quit2"
    ]);
    expect(records[2]).toMatchObject({
      event: "shutdown.reentry",
      entry: "native-quit",
      attemptedEntry: "tray",
      windowId: 9
    });
    expect(records[6]).toMatchObject({
      worker: "core",
      workerPid: 123,
      phase: "exit",
      exitCode: 0
    });
    expect(records[7]).toMatchObject({
      event: "shutdown.will-quit",
      roundElapsedMs: 30
    });
    expect(raw).not.toContain("private manuscript");
    expect(JSON.stringify(consoleInfo.mock.calls)).not.toContain(
      "private manuscript"
    );
  } finally {
    consoleInfo.mockRestore();
    rmSync(directory, { recursive: true, force: true });
  }
});

it("persists standalone window-close diagnostics even when no graceful shutdown round is active", () => {
  const directory = mkdtempSync(join(tmpdir(), "deepwrite-window-close-log-"));
  const consoleInfo = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    const log = createStartupLog(directory);
    const diagnostics = createShutdownDiagnostics(log);
    diagnostics.writeWindowClose("renderer.flush.cancelled", {
      windowId: 3,
      senderId: 12,
      requestId: "flush_1",
      reason: "handshake_timeout",
      elapsedMs: 5_001
    });
    diagnostics.writeWindowClose("window.close.forced", {
      windowId: 3,
      elapsedMs: 0
    });

    const records = readFileSync(log.path, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      event: "window-close.renderer.flush.cancelled",
      windowId: 3,
      senderId: 12,
      requestId: "flush_1",
      reason: "handshake_timeout",
      elapsedMs: 5_001
    });
    expect(records[1]).toMatchObject({
      event: "window-close.window.close.forced",
      windowId: 3,
      elapsedMs: 0
    });
  } finally {
    consoleInfo.mockRestore();
    rmSync(directory, { recursive: true, force: true });
  }
});
