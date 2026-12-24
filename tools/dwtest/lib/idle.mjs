import { stat, writeFile } from "node:fs/promises";
import { insideEnv } from "./paths.mjs";

export const DEFAULT_IDLE_MINUTES = 60;
/** A run waiting for an answer nobody gives must not keep the instance alive. */
const ACTIVE_RUN_LIMIT = 3;

/** Every CLI command counts as use; an environment never started has none. */
export async function touchLastUsed(layout) {
  const file = insideEnv(layout, layout.lastUsedFile);
  await writeFile(file, `${new Date().toISOString()}\n`).catch(() => undefined);
}

/** Milliseconds since the last command; `fallback` when none was recorded. */
export async function idleFor(layout, fallback, now = Date.now()) {
  try {
    return now - (await stat(layout.lastUsedFile)).mtimeMs;
  } catch {
    return now - fallback;
  }
}

export function shouldStopIdle({ idleMs, limitMs, activeRuns }) {
  if (idleMs < limitMs) return false;
  return activeRuns === 0 || idleMs >= limitMs * ACTIVE_RUN_LIMIT;
}
