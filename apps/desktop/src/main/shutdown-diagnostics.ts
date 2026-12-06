import { createId } from "@deepwrite/shared";
import {
  safeShutdownDetails,
  type StartupLog,
  type ShutdownLogDetails
} from "./startup-log";

export type QuitEntry =
  | "native-quit"
  | "tray"
  | "external-restart"
  | "storage-migration"
  | "install-update";

type Details = Omit<ShutdownLogDetails, "roundId" | "entry" | "roundElapsedMs">;

/** One correlation ID from the reversible save phase through Electron's final quit. */
export function createShutdownDiagnostics(
  log: StartupLog,
  now = Date.now,
  createRoundId = () => createId("quit")
) {
  let round:
    | { id: string; startedAt: number; entry: QuitEntry; windowId?: number }
    | undefined;

  function write(event: string, details: Details = {}): void {
    if (!round) return;
    const shutdown: ShutdownLogDetails = {
      roundId: round.id,
      entry: round.entry,
      roundElapsedMs: now() - round.startedAt,
      ...(round.windowId === undefined ? {} : { windowId: round.windowId }),
      ...details
    };
    log.write(`shutdown.${event}`, { shutdown });
    console.info(
      "[shutdown]",
      JSON.stringify({
        event,
        pid: process.pid,
        ...safeShutdownDetails(shutdown)
      })
    );
  }

  function begin(entry: QuitEntry, windowId?: number): void {
    if (round) {
      write("reentry", { attemptedEntry: entry });
      return;
    }
    round = {
      id: createRoundId(),
      entry,
      startedAt: now(),
      ...(windowId === undefined ? {} : { windowId })
    };
    write("begin");
  }

  function cancel(reason: string): void {
    write("cancelled", { reason });
    round = undefined;
  }

  return { begin, write, cancel };
}
