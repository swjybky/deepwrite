import type {
  AntigravityUsageBucket,
  AntigravityUsageGroup
} from "@deepwrite/contracts";

/** The bucket closest to running out, across every group. */
export function tightestQuotaBucket(
  groups: readonly AntigravityUsageGroup[]
): AntigravityUsageBucket | undefined {
  let tightest: AntigravityUsageBucket | undefined;
  for (const group of groups) {
    for (const bucket of group.buckets) {
      if (!tightest || bucket.remainingFraction < tightest.remainingFraction) {
        tightest = bucket;
      }
    }
  }
  return tightest;
}

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
}

/** Time left until `resetAt`, rounded up to the minute; undefined once past. */
export function resetCountdown(
  resetAt: string,
  now: number
): CountdownParts | undefined {
  const target = Date.parse(resetAt);
  if (!Number.isFinite(target) || target <= now) return undefined;
  const totalMinutes = Math.ceil((target - now) / 60_000);
  return {
    days: Math.floor(totalMinutes / 1440),
    hours: Math.floor((totalMinutes % 1440) / 60),
    minutes: totalMinutes % 60
  };
}
