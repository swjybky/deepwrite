import {
  FOCUSED_WRITING_COMPACTION_BUDGET_TOKENS,
  WRITING_SOFT_PRUNE_MAX_TOKENS,
  type ContextCompactionRunSettings
} from "@deepwrite/contracts";
import type { ContextTaskKind } from "./types";

/**
 * Single-line rollback switch for writing-mode soft-prune watermark.
 * Defaults to enabled; can be turned off without schema/data rollback.
 */
export const ENABLE_WRITING_SOFT_PRUNE = true;

const WRITING_SOFT_PRUNE_TASKS = new Set<ContextTaskKind>([
  "long",
  "short-draft",
  "script",
  "academic",
  "mystery"
]);

const FALLBACK_CONTEXT_WINDOW = 128_000;
const FALLBACK_OUTPUT_TOKENS = 16_384;
/** A chapter plus its reasoning routinely needs more than pi's 16k reserve. */
const MAX_OUTPUT_RESERVE = 32_768;
const SAFETY_MARGIN = 8_000;

export interface ContextBudget {
  /** Model window minus output reserve; a request above it may fail. */
  hardLimit: number;
  /** User working budget, never above the hard limit. */
  working: number;
  /** Earlier deterministic soft-prune threshold for writing tasks (no summary call). */
  softPruneAt: number;
  /** Past this, stale tool output and snapshots are pruned. */
  pruneAt: number;
  /** Past this after pruning, older turns are summarized. */
  summarizeAt: number;
  /** Recent context kept verbatim by a summary. */
  keepRecentTokens: number;
  /** Soft summary length target used in the prompt, not a generation cap. */
  summaryTargetTokens: number;
  /** Budget for source content re-attached after a summary. */
  rehydrateTokens: number;
}

export function resolveContextBudget(
  model: { contextWindow: number; maxTokens: number },
  settings: Pick<
    ContextCompactionRunSettings,
    "budgetTokens" | "writingProfile" | "softPruneTokens"
  >,
  task?: ContextTaskKind
): ContextBudget {
  const window =
    model.contextWindow > 0 ? model.contextWindow : FALLBACK_CONTEXT_WINDOW;
  const maxOutput =
    model.maxTokens > 0 ? model.maxTokens : FALLBACK_OUTPUT_TOKENS;
  const outputReserve = Math.min(
    maxOutput,
    MAX_OUTPUT_RESERVE,
    Math.floor(window * 0.25)
  );
  const margin = Math.min(SAFETY_MARGIN, Math.floor(window * 0.05));
  const hardLimit = Math.max(1, window - outputReserve - margin);
  const requestedBudget =
    settings.writingProfile === "focused-writing"
      ? Math.min(
          settings.budgetTokens,
          FOCUSED_WRITING_COMPACTION_BUDGET_TOKENS
        )
      : settings.budgetTokens;
  const working = Math.min(requestedBudget, hardLimit);
  const pruneAt = Math.floor(working * 0.5);
  const isWritingTask =
    task !== undefined && WRITING_SOFT_PRUNE_TASKS.has(task);
  const defaultSoftPrune =
    ENABLE_WRITING_SOFT_PRUNE && isWritingTask
      ? Math.min(Math.floor(working * 0.35), WRITING_SOFT_PRUNE_MAX_TOKENS)
      : pruneAt;
  const softPruneAt = Math.min(
    pruneAt,
    settings.softPruneTokens ?? defaultSoftPrune
  );
  return {
    hardLimit,
    working,
    softPruneAt,
    pruneAt,
    summarizeAt: Math.floor(working * 0.8),
    keepRecentTokens: Math.max(128, Math.floor(working * 0.25)),
    summaryTargetTokens: Math.max(
      128,
      Math.min(6_144, maxOutput, Math.floor(working * 0.15))
    ),
    rehydrateTokens: Math.min(10_000, Math.floor(working * 0.06))
  };
}
