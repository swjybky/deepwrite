import {
  AntigravityUsageResultSchema,
  createAntigravityProcessEnvironment,
  type AntigravityUsageBucket,
  type AntigravityUsageFailureReason,
  type AntigravityUsageGroup,
  type AntigravityUsageResult
} from "@deepwrite/contracts";
import { isRecord } from "@deepwrite/shared";
import {
  discardStage,
  prepareUsageHome,
  type AccountPaths
} from "./antigravity-accounts";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { promisify } from "node:util";

const exec = promisify(execFile);
const DEFAULT_USAGE_TIMEOUT_MS = 30_000;
const DEFAULT_USAGE_MAX_BUFFER = 512 * 1024;

const SIGN_IN_PATTERN =
  /please sign in|not signed in|sign_in_required|unauthenticated|unauthorized|launch the cli without arguments to sign in/iu;
const UNSUPPORTED_PATTERN =
  /unknown command|flag provided but not defined|unknown flag|invalid subcommand/iu;
const NETWORK_PATTERN =
  /\b(?:network|dial|connect|connection|tcp|dns|proxy|timeout|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH|ETIMEDOUT|socket hang up|fetch failed|tls|certificate)\b/iu;

export type AntigravityUsageRunner = (
  executable: string,
  args: string[],
  options: {
    timeout: number;
    maxBuffer: number;
    windowsHide: boolean;
    env: Record<string, string | undefined>;
  }
) => Promise<{ stdout: string; stderr: string }>;

export interface QueryAntigravityUsageOptions {
  account?:
    | {
        home: string;
        stage: AccountPaths;
        system?: boolean;
        email?: string | undefined;
      }
    | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  platform?: NodeJS.Platform | undefined;
  tmp?: string | undefined;
  proxyUrl?: string | undefined;
  useSystemProxy?: boolean | undefined;
  timeout?: number | undefined;
  now?: (() => number) | undefined;
  run?: AntigravityUsageRunner | undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function outputText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Buffer.isBuffer(value)) return value.toString("utf8");
  return "";
}

function classifyFailureText(text: string): AntigravityUsageFailureReason {
  if (SIGN_IN_PATTERN.test(text)) return "sign_in_required";
  if (UNSUPPORTED_PATTERN.test(text)) return "unsupported";
  if (NETWORK_PATTERN.test(text)) return "network";
  return "command_failed";
}

export function classifyAntigravityUsageError(
  error: unknown,
  stderr?: string,
  stdout?: string
): AntigravityUsageFailureReason {
  if (isRecord(error)) {
    if (error.code === "ENOENT") return "not_installed";
    if (error.killed === true || error.code === "ETIMEDOUT") return "timeout";
  }
  const message =
    error instanceof Error
      ? error.message
      : isRecord(error) && typeof error.message === "string"
        ? error.message
        : "";
  return classifyFailureText(
    [stderr ?? "", stdout ?? "", message].filter(Boolean).join("\n")
  );
}

function clampFraction(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function normalizeResetAt(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  return new Date(ms).toISOString();
}

function parseBucket(raw: unknown): AntigravityUsageBucket | undefined {
  if (!isRecord(raw)) return undefined;
  const id = nonEmptyString(raw.id);
  const name = nonEmptyString(raw.name);
  if (!id || !name) return undefined;
  if (
    typeof raw.remaining_fraction !== "number" ||
    !Number.isFinite(raw.remaining_fraction)
  )
    return undefined;
  const window = nonEmptyString(raw.window);
  const description = nonEmptyString(raw.description);
  const resetAt = normalizeResetAt(raw.reset_time);
  return {
    id,
    name,
    ...(window ? { window } : {}),
    ...(description ? { description } : {}),
    remainingFraction: clampFraction(raw.remaining_fraction),
    ...(resetAt ? { resetAt } : {})
  };
}

function parseGroup(raw: unknown): AntigravityUsageGroup | undefined {
  if (!isRecord(raw)) return undefined;
  const name = nonEmptyString(raw.name);
  if (!name || !Array.isArray(raw.buckets)) return undefined;
  const buckets: AntigravityUsageBucket[] = [];
  for (const item of raw.buckets) {
    const bucket = parseBucket(item);
    if (!bucket) return undefined;
    buckets.push(bucket);
  }
  const description = nonEmptyString(raw.description);
  return {
    name,
    ...(description ? { description } : {}),
    buckets
  };
}

export function parseAntigravityUsageOutput(
  stdout: string,
  fetchedAt: string
): AntigravityUsageResult {
  const trimmed = stdout.trim();
  if (!trimmed) return { state: "failed", reason: "parse_failed" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { state: "failed", reason: "parse_failed" };
  }
  if (!isRecord(parsed)) return { state: "failed", reason: "parse_failed" };

  if (
    typeof parsed.status === "string" &&
    parsed.status.trim().toUpperCase() !== "SUCCESS"
  ) {
    const detail = [
      typeof parsed.response === "string" ? parsed.response : "",
      typeof parsed.error === "string"
        ? parsed.error
        : isRecord(parsed.error) && typeof parsed.error.message === "string"
          ? parsed.error.message
          : "",
      typeof parsed.message === "string" ? parsed.message : ""
    ]
      .filter(Boolean)
      .join("\n");
    return { state: "failed", reason: classifyFailureText(detail) };
  }

  const command = parsed.command;
  if (!isRecord(command)) return { state: "failed", reason: "parse_failed" };
  if (command.name !== undefined && command.name !== "usage")
    return { state: "failed", reason: "parse_failed" };
  const data = command.data;
  if (!isRecord(data) || !Array.isArray(data.groups))
    return { state: "failed", reason: "parse_failed" };

  const groups: AntigravityUsageGroup[] = [];
  for (const rawGroup of data.groups) {
    const group = parseGroup(rawGroup);
    if (!group) return { state: "failed", reason: "parse_failed" };
    groups.push(group);
  }
  const description = nonEmptyString(data.description);
  const candidate = {
    state: "ready" as const,
    fetchedAt,
    ...(description ? { description } : {}),
    groups
  };
  const validated = AntigravityUsageResultSchema.safeParse(candidate);
  return validated.success
    ? validated.data
    : { state: "failed", reason: "parse_failed" };
}

export async function queryAntigravityUsage(
  executable: string,
  options: QueryAntigravityUsageOptions = {}
): Promise<AntigravityUsageResult> {
  const {
    env = process.env,
    platform = process.platform,
    tmp = tmpdir(),
    proxyUrl,
    useSystemProxy = true,
    timeout = DEFAULT_USAGE_TIMEOUT_MS,
    now = Date.now,
    run
  } = options;
  const runOptions = {
    timeout,
    maxBuffer: DEFAULT_USAGE_MAX_BUFFER,
    windowsHide: true,
    env: createAntigravityProcessEnvironment(env, tmp, platform === "win32", {
      proxyUrl,
      useSystemProxy
    })
  };
  const { account } = options;
  try {
    if (account) {
      const isolated = await prepareUsageHome(
        account.home,
        account.stage,
        account.email
      );
      // Only the system profile can also be signed in via the OS keyring.
      if (isolated) Object.assign(runOptions.env, isolated);
      else if (!account.system)
        return { state: "failed", reason: "sign_in_required" };
    }
    const { stdout } = run
      ? await run(executable, ["usage", "--json"], runOptions)
      : await exec(executable, ["usage", "--json"], {
          ...runOptions,
          encoding: "utf8"
        });
    return parseAntigravityUsageOutput(
      outputText(stdout),
      new Date(now()).toISOString()
    );
  } catch (error) {
    const stderr = isRecord(error) ? outputText(error.stderr) : "";
    const stdout = isRecord(error) ? outputText(error.stdout) : "";
    return {
      state: "failed",
      reason: classifyAntigravityUsageError(error, stderr, stdout)
    };
  } finally {
    if (account) await discardStage(account.stage);
  }
}
