import { t } from "../../i18n";
import { ConversationCheckpointSchema } from "@deepwrite/contracts/renderer";
import type { ChatContextCompaction } from "../../types/conversation";
import { boundedCompactions } from "./context-compaction";
import { validDate } from "./shared";
import { isRecord } from "@deepwrite/shared";

const REASONS = new Set([
  "threshold",
  "overflow",
  "manual",
  "run_limit",
  "idle"
]);
const LEVELS = new Set(["prune", "summary"]);
const STATUSES = new Set(["running", "completed", "failed"]);

function optionalCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : undefined;
}

export function parseStoredContextCompactions(
  value: unknown
): ChatContextCompaction[] {
  if (!Array.isArray(value)) return [];
  return boundedCompactions(
    value.flatMap((item) => {
      if (
        !isRecord(item) ||
        typeof item.id !== "string" ||
        !STATUSES.has(String(item.status)) ||
        !REASONS.has(String(item.reason)) ||
        !validDate(item.createdAt)
      ) {
        return [];
      }
      const checkpoint = ConversationCheckpointSchema.safeParse(
        item.checkpoint
      );
      const tokensBefore = optionalCount(item.tokensBefore);
      const tokensAfter = optionalCount(item.tokensAfter);
      const level = LEVELS.has(String(item.level))
        ? (item.level as NonNullable<ChatContextCompaction["level"]>)
        : undefined;
      const parsed: ChatContextCompaction = {
        id: item.id,
        // A run that was interrupted mid-compaction never finished it.
        status:
          item.status === "running"
            ? "failed"
            : (item.status as ChatContextCompaction["status"]),
        reason: item.reason as ChatContextCompaction["reason"],
        createdAt: item.createdAt,
        ...(validDate(item.completedAt)
          ? { completedAt: item.completedAt }
          : {}),
        ...(level ? { level } : {}),
        ...(tokensBefore !== undefined ? { tokensBefore } : {}),
        ...(tokensAfter !== undefined ? { tokensAfter } : {}),
        ...(checkpoint.success ? { checkpoint: checkpoint.data } : {}),
        ...(typeof item.errorMessage === "string"
          ? { errorMessage: item.errorMessage }
          : item.status === "running"
            ? {
                errorMessage: t(
                  "workspace.contextCompaction.compactionWasNotCompletedTheRunWasInterrupted"
                )
              }
            : {})
      };
      return [parsed];
    })
  );
}
