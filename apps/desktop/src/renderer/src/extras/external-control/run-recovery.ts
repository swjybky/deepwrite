import type {
  DeepWriteApi,
  ExternalRunRecovery,
  ExternalWindowTarget
} from "@deepwrite/contracts/renderer";
import { isRecord, jsonClone } from "@deepwrite/shared";

const key = (runId: string) =>
  `conversation-preferences:external-run:${encodeURIComponent(runId)}`;

const ALLOWED_RECOVERY_KEYS = new Set([
  "runId",
  "sessionId",
  "assistantId",
  "lastStatus",
  "internalRunId",
  "target",
  "mode"
]);
const ALLOWED_STATUSES = new Set<
  NonNullable<ExternalRunRecovery["lastStatus"]>
>([
  "running",
  "waiting_for_input",
  "waiting_for_user",
  "completed",
  "failed",
  "stopped",
  "interrupted"
]);
const ALLOWED_TARGET_KINDS = new Set<ExternalWindowTarget["kind"]>([
  "short",
  "script",
  "long",
  "academic",
  "wemedia",
  "mystery",
  "library"
]);

function parseId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 160 ? trimmed : undefined;
}

function parseExternalRunRecovery(
  value: unknown
): ExternalRunRecovery | undefined {
  if (!isRecord(value)) return undefined;
  for (const field of Object.keys(value)) {
    if (!ALLOWED_RECOVERY_KEYS.has(field)) return undefined;
  }
  const runId = parseId(value.runId);
  const sessionId = parseId(value.sessionId);
  const assistantId = parseId(value.assistantId);
  if (!runId || !sessionId || !assistantId) return undefined;
  const rawTarget = value.target;
  if (!isRecord(rawTarget)) return undefined;
  for (const field of Object.keys(rawTarget)) {
    if (field !== "kind" && field !== "id") return undefined;
  }
  const targetId = parseId(rawTarget.id);
  if (
    typeof rawTarget.kind !== "string" ||
    !ALLOWED_TARGET_KINDS.has(rawTarget.kind as ExternalWindowTarget["kind"]) ||
    !targetId
  ) {
    return undefined;
  }
  const lastStatus = value.lastStatus;
  if (
    lastStatus !== undefined &&
    (typeof lastStatus !== "string" ||
      !ALLOWED_STATUSES.has(
        lastStatus as NonNullable<ExternalRunRecovery["lastStatus"]>
      ))
  ) {
    return undefined;
  }
  const internalRunId =
    value.internalRunId === undefined
      ? undefined
      : parseId(value.internalRunId);
  if (value.internalRunId !== undefined && !internalRunId) return undefined;
  const mode = value.mode;
  if (mode !== undefined && mode !== "normal" && mode !== "team") {
    return undefined;
  }
  return {
    runId,
    sessionId,
    assistantId,
    target: {
      kind: rawTarget.kind as ExternalWindowTarget["kind"],
      id: targetId
    },
    ...(lastStatus !== undefined
      ? {
          lastStatus: lastStatus as NonNullable<
            ExternalRunRecovery["lastStatus"]
          >
        }
      : {}),
    ...(internalRunId !== undefined ? { internalRunId } : {}),
    ...(mode !== undefined ? { mode } : {})
  };
}

export function createExternalRunRecovery(api: () => DeepWriteApi | undefined) {
  let writes = Promise.resolve();
  return {
    flush: () => writes,
    async load(runId: string): Promise<ExternalRunRecovery | undefined> {
      await writes;
      const value = await api()?.conversationPersistence?.load(key(runId));
      if (value === undefined) return undefined;
      const parsed = parseExternalRunRecovery(value);
      return parsed && parsed.runId === runId ? parsed : undefined;
    },
    save(value: ExternalRunRecovery): Promise<void> {
      const snapshot = parseExternalRunRecovery(jsonClone(value));
      if (!snapshot) {
        throw new Error("Invalid external run recovery snapshot.");
      }
      const next = writes.then(() =>
        api()?.conversationPersistence?.save(key(snapshot.runId), snapshot)
      );
      writes = next.catch(() => undefined);
      return next;
    }
  };
}
