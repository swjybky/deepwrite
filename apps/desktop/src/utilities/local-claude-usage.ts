import type { Query } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { record } from "./antigravity-permission";
import { claudePlanName } from "./local-claude-auth";
import type { LocalAgentProbe } from "./local-agent-sdk";

type Limits = NonNullable<LocalAgentProbe["limits"]>;
const timestamp = z.iso.datetime({ offset: true });

function label(value: unknown) {
  const name = typeof value === "string" ? value.trim() : "";
  return /^[\p{L}\p{N} ._()+/-]{1,80}$/u.test(name) ? name : undefined;
}

// Only pass plan windows through IPC. Never infer remaining quota from the
// session's cost, token count, overage credits or transcript analytics.
function windows(raw: unknown): Limits {
  const data = record(raw);
  const limits = new Map<string, Limits[number]>();
  function add(name: "5h" | "7d", value: unknown, scope?: string) {
    const row = record(value);
    const used = row.percent ?? row.utilization;
    const precise = row.percent_precise ?? row.utilization_precise;
    if (
      typeof used !== "number" ||
      !Number.isFinite(used) ||
      used < 0 ||
      used > 100
    )
      return;
    // A blocked window can still have a fractional reading below 100.
    const display =
      used < 100 &&
      typeof precise === "number" &&
      precise >= 0 &&
      precise <= 100 &&
      Math.abs(precise - used) < 1
        ? precise
        : used;
    const reset = timestamp.safeParse(row.resets_at);
    const key = scope?.toLowerCase() ?? name;
    if (!limits.has(key))
      limits.set(key, {
        name,
        ...(scope ? { scope } : {}),
        remaining: Math.round((100 - display) * 10) / 10,
        ...(reset.success
          ? { resetsAt: new Date(reset.data).toISOString() }
          : {})
      });
  }
  // Recent CLIs include the server's ordered /usage meters. Older versions
  // report each window as a named property instead.
  if (Array.isArray(data.limits)) {
    for (const value of data.limits) {
      const row = record(value);
      if (row.kind === "session") add("5h", row);
      if (row.kind === "weekly_all") add("7d", row);
      if (row.kind === "weekly_scoped") {
        const scope = record(row.scope);
        const name = label(record(scope.model ?? scope.surface).display_name);
        if (name) add("7d", row, name);
      }
    }
  } else {
    add("5h", data.five_hour);
    add("7d", data.seven_day);
    if (Array.isArray(data.model_scoped)) {
      for (const value of data.model_scoped) {
        const name = label(record(value).display_name);
        if (name) add("7d", value, name);
      }
    }
    add("7d", data.seven_day_opus, "Opus");
    add("7d", data.seven_day_sonnet, "Sonnet");
    add("7d", data.seven_day_oauth_apps, "OAuth");
  }
  return [...limits.values()];
}

export async function readClaudeLimits(
  session: Query,
  subscription: string
): Promise<Limits> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const usage = await Promise.race([
      session.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({
        skipBehaviors: true
      }),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 5000);
      })
    ]);
    if (
      usage?.rate_limits_available !== true ||
      claudePlanName(usage.subscription_type) !== claudePlanName(subscription)
    )
      return [];
    return windows(usage.rate_limits);
  } catch {
    // This optional SDK method can be absent, unsupported or offline. The
    // account and model checks have already succeeded independently.
    return [];
  } finally {
    clearTimeout(timer);
  }
}
