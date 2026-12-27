import { createHash } from "node:crypto";
import { isAbsolute, join, relative } from "node:path";
import type { ModelReasoningEffort } from "@openai/codex-sdk";
import { record } from "./antigravity-permission";
import type { LocalSdkContext, LocalAgentProbe } from "./local-agent-sdk";
import {
  checkCodexConfig,
  codexFlags,
  codexProjectFlags,
  restrictedConfig
} from "./local-codex-config";
import {
  CodexProbeError,
  type CodexServer,
  withCodexServer
} from "./local-codex-server";
import { AGENT_DIRECTORIES } from "./work-mapping-layout";

const efforts: ModelReasoningEffort[] = [
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "persistent"
];

export function reasoningEffort(value: unknown) {
  return efforts.find((level) => level === value);
}

async function readModels(server: CodexServer) {
  const models = new Map<string, LocalAgentProbe["models"][number]>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await server.request("model/list", {
      cursor,
      limit: 100,
      includeHidden: false
    });
    if (!Array.isArray(page.data)) throw new CodexProbeError("incompatible");
    for (const entry of page.data) {
      const model = record(entry);
      const id = model.model;
      if (
        model.hidden ||
        typeof id !== "string" ||
        !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/u.test(id)
      )
        continue;
      const supported = Array.isArray(model.supportedReasoningEfforts)
        ? model.supportedReasoningEfforts
        : [];
      const thoughtLevels = supported.flatMap((item) => {
        const level = reasoningEffort(record(item).reasoningEffort);
        return level ? [{ id: level, name: level }] : [];
      });
      const defaultLevel = thoughtLevels.find(
        (level) => level.id === model.defaultReasoningEffort
      );
      models.set(id, {
        id,
        name:
          typeof model.displayName === "string" && model.displayName.trim()
            ? model.displayName.trim().slice(0, 160)
            : id,
        thoughtLevels,
        ...(defaultLevel ? { defaultThoughtLevel: defaultLevel.id } : {})
      });
    }
    if (page.nextCursor == null) break;
    if (
      typeof page.nextCursor !== "string" ||
      !page.nextCursor ||
      cursors.has(page.nextCursor) ||
      cursors.size >= 32
    )
      throw new CodexProbeError("incompatible");
    cursor = page.nextCursor;
    cursors.add(cursor);
  } while (cursor);
  return [...models.values()];
}

function limitWindows(data: Record<string, unknown>) {
  const quota = record(
    record(data.rateLimitsByLimitId).codex ?? data.rateLimits
  );
  return [quota.primary, quota.secondary].flatMap((window) => {
    const {
      usedPercent,
      windowDurationMins: minutes,
      resetsAt
    } = record(window);
    if (
      typeof usedPercent !== "number" ||
      usedPercent < 0 ||
      usedPercent > 100 ||
      typeof minutes !== "number" ||
      !Number.isSafeInteger(minutes) ||
      minutes < 1
    )
      return [];
    const name =
      minutes % 1440 === 0
        ? `${minutes / 1440}d`
        : minutes % 60 === 0
          ? `${minutes / 60}h`
          : `${minutes}m`;
    const reset =
      typeof resetsAt === "number" && resetsAt > 0
        ? new Date(resetsAt * 1000)
        : undefined;
    return [
      {
        name,
        remaining: 100 - usedPercent,
        ...(reset && Number.isFinite(reset.getTime())
          ? { resetsAt: reset.toISOString() }
          : {})
      }
    ];
  });
}

async function readIdentity(
  server: CodexServer,
  isolated: boolean
): Promise<LocalAgentProbe> {
  const response = await server.request("account/read", {
    refreshToken: false
  });
  const account = record(response.account);
  if (response.account === null && response.requiresOpenaiAuth === true)
    return { state: "signed_out", models: [] };
  if (account.type === "apiKey")
    return { state: "restricted", models: [], auth: "api" };
  if (account.type !== "chatgpt") return { state: "restricted", models: [] };
  const email =
    typeof account.email === "string" ? account.email.trim().toLowerCase() : "";
  const masked = /^([^@\s])[^@\s]*@([^@\s])[^@\s]*$/u.exec(email);
  const userId =
    typeof response.userId === "string" ? response.userId.trim() : "";
  const summary = {
    auth: "chatgpt" as const,
    ...(masked ? { account: `${masked[1]}***@${masked[2]}***` } : {})
  };
  if (!isolated || response.requiresOpenaiAuth !== true || (!userId && !masked))
    return { state: "restricted", models: [], ...summary };

  const identity = createHash("sha256")
    .update(
      JSON.stringify([
        "codex",
        userId || email,
        account.workspaceName,
        account.planType
      ])
    )
    .digest("hex");
  return { state: "ready", models: [], identity, ...summary };
}

async function readAccount(
  server: CodexServer,
  isolated: boolean
): Promise<LocalAgentProbe> {
  const { identity, ...summary } = await readIdentity(server, isolated);
  if (!identity) return summary;
  const models = await readModels(server);
  // Some local versions and plans do not expose a quota endpoint.
  const quota = await server.request("account/rateLimits/read");
  const limits = limitWindows(quota);
  if (
    quota.ordinaryUsageAllowed === false ||
    record(quota.rateLimits).spendControlReached === true
  )
    return { ...summary, state: "restricted", limits };
  if (!models.length) return { ...summary, state: "offline", limits };
  return { ...summary, identity, models, limits };
}

// The local server can publish its initial account/updated notification
// during the first read. Require a stable snapshot before sending work.
async function readStableAccount(
  server: CodexServer,
  signal: AbortSignal,
  read: () => Promise<LocalAgentProbe>
) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const version = server.accountVersion;
    const snapshot = await read();
    signal.throwIfAborted();
    if (server.accountVersion === version) return snapshot;
  }
  throw new CodexProbeError("offline");
}

/** Skills from outside the book, which would sit beside the book's own. */
async function outsideSkills(server: CodexServer, cwd: string) {
  const { data } = await server.request("skills/list", { cwds: [cwd] });
  const own = join(cwd, AGENT_DIRECTORIES.codex, "skills");
  return (Array.isArray(data) ? data : []).flatMap((item) => {
    const { skills } = record(item);
    return (Array.isArray(skills) ? skills : []).flatMap((skill) => {
      const { path, enabled } = record(skill);
      if (typeof path !== "string" || enabled === false) return [];
      const local = relative(own, path);
      return local.startsWith("..") || isAbsolute(local) ? [path] : [];
    });
  });
}

/** Returns the flags that load this book's folder, and only that. */
export async function verifyCodexRun(
  ctx: LocalSdkContext,
  config: typeof restrictedConfig,
  identity: string
): Promise<string[]> {
  const flags = [...codexFlags(config), ...codexProjectFlags(ctx.cwd)];
  return withCodexServer(ctx, flags, async (server) => {
    const disabled = await checkCodexConfig(ctx, server, config, true);
    if (!disabled || Object.keys(disabled).length)
      throw new CodexProbeError("restricted");
    await readStableAccount(server, ctx.signal, async () => {
      const account = await readIdentity(server, true);
      if (account.identity !== identity)
        throw new CodexProbeError("restricted");
      return account;
    });
    return [
      ...codexFlags(config),
      ...codexProjectFlags(ctx.cwd, await outsideSkills(server, ctx.cwd))
    ];
  });
}

export async function probeCodex(
  ctx: LocalSdkContext,
  requested?: typeof restrictedConfig
): Promise<{ snapshot: LocalAgentProbe; config: typeof restrictedConfig }> {
  const config = requested ?? restrictedConfig;
  const result = await withCodexServer(
    ctx,
    codexFlags(config),
    async (server) => {
      const disabled = await checkCodexConfig(ctx, server, config);
      if (!requested && disabled && Object.keys(disabled).length)
        return { disabled };
      const isolated = disabled !== null && !Object.keys(disabled).length;
      const snapshot = await readStableAccount(server, ctx.signal, () =>
        readAccount(server, isolated)
      );
      return { snapshot, config };
    }
  );
  // Do not advertise readiness until the CLI has honored every inherited
  // server opt-out. An additional service appearing on recheck fails closed.
  return "disabled" in result
    ? probeCodex(ctx, { ...restrictedConfig, ...result.disabled })
    : result;
}
