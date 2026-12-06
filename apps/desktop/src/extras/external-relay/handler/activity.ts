import { findExternalControlTool } from "@deepwrite/contracts/external-control";
import { join } from "node:path";
import { createAuditLog } from "../../external-control/audit-log";
import type { RemoteCallContext } from "./types";

const phases = [
  "pending",
  "accepted",
  "committed",
  "returned",
  "unknown",
  "denied"
] as const;
export type ActivityPhase = (typeof phases)[number];
export interface RemoteActivity {
  traceId: string;
  tool: string;
  time: string;
  phase: ActivityPhase;
}
const MAX_RECENT = 50;
const TRIM_INTERVAL = 100;
const traceKey = (context: RemoteCallContext) =>
  JSON.stringify([context.epoch, context.traceId]);

export function createRemoteActivity(
  directory: string,
  changed?: (entry: RemoteActivity) => void
) {
  const audit = createAuditLog(
    () => join(directory, "activity.jsonl"),
    console.warn
  );
  const active = new Map<string, { tool: string; lost: boolean }>();
  let writes = TRIM_INTERVAL;
  let tail = Promise.resolve();

  function log(
    context: RemoteCallContext,
    tool: string,
    requestedPhase: ActivityPhase,
    digest?: string
  ): Promise<void> {
    const time = new Date().toISOString();
    // A business commit can still finish after the HTTP writer disappears.
    const phase =
      requestedPhase === "returned" && active.get(traceKey(context))?.lost
        ? "unknown"
        : requestedPhase;
    const entry = { traceId: context.traceId, tool, time, phase };
    const result = tail.then(async () => {
      await audit.append({
        time,
        tool,
        client: context.auth.grantId,
        result: phase,
        target: {
          traceId: context.traceId,
          epoch: context.epoch,
          subject: context.auth.subjectId,
          ...(digest && { digest })
        }
      });
      if (++writes >= TRIM_INTERVAL) {
        writes = 0;
        await audit.trim();
      }
    });
    tail = result.catch(() => undefined);
    changed?.(entry);
    return result;
  }

  return {
    log,
    start(context: RemoteCallContext, tool: string) {
      active.set(traceKey(context), { tool, lost: false });
    },
    finish(context: RemoteCallContext) {
      active.delete(traceKey(context));
    },
    async recentActivity(): Promise<RemoteActivity[]> {
      await tail;
      return (await audit.recent(MAX_RECENT)).flatMap((row) => {
        const phase = phases.find((p) => p === row.result);
        const traceId = row.target.traceId;
        return phase && traceId
          ? [{ traceId, tool: row.tool, time: row.time, phase }]
          : [];
      });
    },
    async transportLost(
      context: RemoteCallContext,
      tool?: string
    ): Promise<void> {
      const call = active.get(traceKey(context));
      if (call?.lost) return;
      if (call) call.lost = true;
      let name = call?.tool ?? (tool && findExternalControlTool(tool)?.name);
      if (!name) {
        await tail;
        const earlier = (await audit.recent(MAX_RECENT)).find(
          (entry) =>
            entry.target.traceId === context.traceId &&
            entry.target.epoch === context.epoch
        );
        if (earlier?.result === "unknown") return;
        name = earlier?.tool;
      }
      await log(context, name ?? "mcp", "unknown");
    }
  };
}
