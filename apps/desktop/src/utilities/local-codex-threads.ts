import { lstat, open, readdir, realpath } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { escapeRegExp } from "@deepwrite/shared";
import { record } from "./antigravity-permission";
import type { LocalSdkContext, LocalSdkRun } from "./local-agent-sdk";
import {
  codexFlags,
  codexMemberDisplayName,
  restrictedConfig,
  UNIDENTIFIED_CODEX_MEMBER
} from "./local-codex-config";
import { withCodexServer } from "./local-codex-server";

type CodexRole = LocalSdkRun["members"][number];

interface ChildThreadMetadata {
  cwd?: string;
  parentThreadId?: string;
  agentRole?: string;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function parseThreadSpawn(source: unknown): {
  parentThreadId?: string;
  agentRole?: string;
} {
  let parsed = source;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return {};
    }
  }
  const root = record(parsed);
  const subagent = record(root.subagent ?? root.subAgent);
  const spawn = record(subagent.thread_spawn ?? subagent.threadSpawn);
  const parentThreadId = stringValue(
    spawn.parent_thread_id ?? spawn.parentThreadId
  );
  const agentRole = stringValue(spawn.agent_role ?? spawn.agentRole);
  return {
    ...(parentThreadId ? { parentThreadId } : {}),
    ...(agentRole ? { agentRole } : {})
  };
}

async function normalizePath(path: string): Promise<string> {
  const resolved = await realpath(path).catch(() => resolve(path));
  const trimmed =
    resolved.length > 1 && resolved.endsWith(sep)
      ? resolved.slice(0, -1)
      : resolved;
  return process.platform === "win32" ? trimmed.toLowerCase() : trimmed;
}

async function readFirstLine(filePath: string): Promise<string | undefined> {
  const stat = await lstat(filePath).catch(() => undefined);
  if (!stat?.isFile() || stat.isSymbolicLink()) return undefined;
  const handle = await open(filePath, "r").catch(() => undefined);
  if (!handle) return undefined;
  try {
    const buffer = Buffer.allocUnsafe(64 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead <= 0) return undefined;
    const text = buffer.subarray(0, bytesRead).toString("utf8");
    const newline = text.indexOf("\n");
    return (newline >= 0 ? text.slice(0, newline) : text).trim();
  } finally {
    await handle.close().catch(() => undefined);
  }
}

async function readRolloutMeta(
  filePath: string,
  childId: string
): Promise<ChildThreadMetadata | undefined> {
  const line = await readFirstLine(filePath);
  if (!line) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }
  const entry = record(parsed);
  if (entry.type !== "session_meta") return undefined;
  const payload = record(entry.payload);
  if (stringValue(payload.id) !== childId) return undefined;
  const spawn = parseThreadSpawn(payload.source);
  const cwd = stringValue(payload.cwd);
  const agentRole = stringValue(payload.agent_role) ?? spawn.agentRole;
  const parentThreadId =
    stringValue(payload.parent_thread_id) ?? spawn.parentThreadId;
  return {
    ...(cwd ? { cwd } : {}),
    ...(parentThreadId ? { parentThreadId } : {}),
    ...(agentRole ? { agentRole } : {})
  };
}

async function findRolloutFile(
  root: string,
  childId: string,
  depth = 0
): Promise<string | undefined> {
  if (depth > 4) return undefined;
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const suffix = `${childId}.jsonl`;
  const dirs: string[] = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    if (entry.isFile() && entry.name.endsWith(suffix)) {
      if (entry.name === suffix || entry.name.endsWith(`-${suffix}`))
        return join(root, entry.name);
    } else if (entry.isDirectory()) {
      dirs.push(entry.name);
    }
  }
  dirs.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  for (const dir of dirs) {
    const found = await findRolloutFile(join(root, dir), childId, depth + 1);
    if (found) return found;
  }
  return undefined;
}

async function hasStateDatabase(codexHome: string): Promise<boolean> {
  const entries = await readdir(codexHome, { withFileTypes: true }).catch(
    () => []
  );
  return entries.some(
    (entry) =>
      entry.isFile() &&
      !entry.isSymbolicLink() &&
      /^state_\d+\.sqlite$/u.test(entry.name)
  );
}

async function readThreadViaAppServer(
  ctx: LocalSdkContext,
  childId: string
): Promise<ChildThreadMetadata | undefined> {
  try {
    const response = await withCodexServer(
      ctx,
      codexFlags(restrictedConfig),
      (server) =>
        server.request("thread/read", {
          threadId: childId,
          includeTurns: false
        })
    );
    const thread = record(response.thread);
    if (stringValue(thread.id) !== childId) return undefined;
    const spawn = parseThreadSpawn(thread.source);
    const cwd = stringValue(thread.cwd);
    const parentThreadId =
      stringValue(thread.parentThreadId) ?? spawn.parentThreadId;
    const agentRole = stringValue(thread.agentRole) ?? spawn.agentRole;
    return {
      ...(cwd ? { cwd } : {}),
      ...(parentThreadId ? { parentThreadId } : {}),
      ...(agentRole ? { agentRole } : {})
    };
  } catch {
    return undefined;
  }
}

async function readNativeChildThreadMeta(
  ctx: LocalSdkContext,
  codexHome: string,
  childId: string
): Promise<{
  hasPersistence: boolean;
  meta?: ChildThreadMetadata;
}> {
  const sessionsDir = join(codexHome, "sessions");
  const hasSessions = (
    await lstat(sessionsDir).catch(() => undefined)
  )?.isDirectory();
  const hasState = await hasStateDatabase(codexHome);
  const hasPersistence = Boolean(hasSessions) || hasState;
  if (!hasPersistence) return { hasPersistence: false };

  let meta: ChildThreadMetadata | undefined;
  if (hasSessions) {
    const rolloutFile = await findRolloutFile(sessionsDir, childId);
    if (rolloutFile) meta = await readRolloutMeta(rolloutFile, childId);
  }
  if (
    hasState &&
    (!meta || !meta.agentRole || !meta.parentThreadId || !meta.cwd)
  ) {
    const rpcMeta = await readThreadViaAppServer(ctx, childId);
    if (rpcMeta) {
      meta = {
        ...rpcMeta,
        ...meta,
        ...(meta?.agentRole
          ? { agentRole: meta.agentRole }
          : rpcMeta.agentRole
            ? { agentRole: rpcMeta.agentRole }
            : {}),
        ...(meta?.parentThreadId
          ? { parentThreadId: meta.parentThreadId }
          : rpcMeta.parentThreadId
            ? { parentThreadId: rpcMeta.parentThreadId }
            : {}),
        ...(meta?.cwd
          ? { cwd: meta.cwd }
          : rpcMeta.cwd
            ? { cwd: rpcMeta.cwd }
            : {})
      };
    }
  }
  return { hasPersistence, ...(meta ? { meta } : {}) };
}

function matchMemberByRoleId(
  roleId: string,
  members: readonly CodexRole[]
): CodexRole | undefined {
  const exact = members.find((member) => member.nativeName === roleId);
  if (exact) return exact;
  const lowered = roleId.toLowerCase();
  return members.find((member) => member.nativeName.toLowerCase() === lowered);
}

function firstNonEmptyLine(text: string): string {
  for (const line of text.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (trimmed) return trimmed;
  }
  return "";
}

function matchSingleMember(
  members: readonly CodexRole[],
  fullLowered: string,
  headerLowered: string,
  predicate: (member: CodexRole, text: string) => boolean
): { matched?: CodexRole; ambiguous: boolean } {
  const fullHits = members.filter((member) => predicate(member, fullLowered));
  if (fullHits.length === 1) return { matched: fullHits[0]!, ambiguous: false };
  if (fullHits.length > 1) {
    if (headerLowered && headerLowered !== fullLowered) {
      const headerHits = fullHits.filter((member) =>
        predicate(member, headerLowered)
      );
      if (headerHits.length === 1) {
        return { matched: headerHits[0]!, ambiguous: false };
      }
    }
    return { ambiguous: true };
  }
  return { ambiguous: false };
}

/**
 * Fallback matching when Codex did not persist a role matching the roster
 * (for example, when spawning with the built-in `default` role or without
 * persisted metadata). Accepts only a single unambiguous match and never
 * guesses by roster order.
 */
export function matchUniqueMemberFromPrompt(
  prompt: string | null,
  members: readonly CodexRole[]
): CodexRole | undefined {
  const text = prompt?.trim();
  if (!text || !members.length) return undefined;
  const lowered = text.toLowerCase();
  const headerLowered = firstNonEmptyLine(text).toLowerCase();

  const nativeResult = matchSingleMember(
    members,
    lowered,
    headerLowered,
    (member, haystack) =>
      new RegExp(
        `(?<![a-z0-9_-])${escapeRegExp(member.nativeName.toLowerCase())}(?![a-z0-9_-])`,
        "u"
      ).test(haystack)
  );
  if (nativeResult.matched) return nativeResult.matched;
  if (nativeResult.ambiguous) return undefined;

  const mentionResult = matchSingleMember(
    members,
    lowered,
    headerLowered,
    (member, haystack) => {
      const display = codexMemberDisplayName(member).toLowerCase();
      if (!display) return false;
      return new RegExp(
        `#${escapeRegExp(display)}(?=$|[\\s,，。.:：;；!！?？)）\\]】>》"'“”])`,
        "u"
      ).test(haystack);
    }
  );
  if (mentionResult.matched) return mentionResult.matched;
  if (mentionResult.ambiguous) return undefined;

  const displayResult = matchSingleMember(
    members,
    lowered,
    headerLowered,
    (member, haystack) => {
      const display = codexMemberDisplayName(member).toLowerCase();
      const full = member.description.trim().toLowerCase();
      return (
        (Boolean(display) && haystack.includes(display)) ||
        (Boolean(full) && haystack.includes(full))
      );
    }
  );
  return displayResult.matched;
}

const MENTION_PRECEDING_INVALID = /[A-Za-z0-9_./:#-]/u;
const MENTION_TRAILING_BOUNDARY_RE =
  /^$|^[\s,，。.:：;；!！?？、)）\]】}｝>》"'“”]/u;

/**
 * Extract explicitly #mentioned team members from the current user prompt.
 * Matches longest unique display name or nativeName first, ignoring Markdown
 * headings (`## ...`), URL fragments, and ambiguous duplicate display names.
 */
export function resolveExplicitCodexMembers(
  prompt: string | null | undefined,
  members: readonly CodexRole[]
): CodexRole[] {
  const text = prompt?.trim();
  if (!text || !members.length) return [];

  const displayCounts = new Map<string, number>();
  for (const member of members) {
    const display = codexMemberDisplayName(member).trim().toLowerCase();
    if (!display) continue;
    displayCounts.set(display, (displayCounts.get(display) ?? 0) + 1);
  }

  const candidates: Array<{ token: string; member: CodexRole }> = [];
  for (const member of members) {
    const display = codexMemberDisplayName(member).trim().toLowerCase();
    if (display && displayCounts.get(display) === 1) {
      candidates.push({ token: display, member });
    }
    const native = member.nativeName.trim().toLowerCase();
    if (native && native !== display) {
      candidates.push({ token: native, member });
    }
  }
  candidates.sort((a, b) => b.token.length - a.token.length);

  const lowered = text.toLowerCase();
  const matched: CodexRole[] = [];
  const seen = new Set<string>();

  for (let index = 0; index < lowered.length; index += 1) {
    if (lowered[index] !== "#") continue;
    if (index > 0 && MENTION_PRECEDING_INVALID.test(lowered[index - 1]!)) {
      continue;
    }
    const rest = lowered.slice(index + 1);
    for (const candidate of candidates) {
      if (!rest.startsWith(candidate.token)) continue;
      const after = rest.slice(
        candidate.token.length,
        candidate.token.length + 1
      );
      if (!MENTION_TRAILING_BOUNDARY_RE.test(after)) continue;
      if (!seen.has(candidate.member.nativeName)) {
        seen.add(candidate.member.nativeName);
        matched.push(candidate.member);
      }
      index += candidate.token.length;
      break;
    }
  }

  return matched;
}

export async function resolveCodexChildRole(options: {
  ctx: LocalSdkContext;
  codexHome: string;
  childId: string;
  expectedParentIds: ReadonlySet<string>;
  expectedCwd: string;
  members: readonly CodexRole[];
  prompt: string | null;
}): Promise<string | undefined> {
  const {
    ctx,
    codexHome,
    childId,
    expectedParentIds,
    expectedCwd,
    members,
    prompt
  } = options;

  let persisted = await readNativeChildThreadMeta(ctx, codexHome, childId);
  if (!persisted.meta && persisted.hasPersistence && !ctx.signal.aborted) {
    await new Promise((resolveTimer) => setTimeout(resolveTimer, 25));
    if (!ctx.signal.aborted) {
      persisted = await readNativeChildThreadMeta(ctx, codexHome, childId);
    }
  }

  if (persisted.meta) {
    const { parentThreadId, cwd, agentRole } = persisted.meta;
    if (
      expectedParentIds.size > 0 &&
      (!parentThreadId || !expectedParentIds.has(parentThreadId))
    )
      return undefined;
    if (!cwd) return undefined;
    const [actualCwd, targetCwd] = await Promise.all([
      normalizePath(cwd),
      normalizePath(expectedCwd)
    ]);
    if (actualCwd !== targetCwd) return undefined;
    const matched = agentRole
      ? matchMemberByRoleId(agentRole, members)
      : undefined;
    if (matched) return matched.nativeName;
  }

  return matchUniqueMemberFromPrompt(prompt, members)?.nativeName;
}

/** The agent behind one MCP call. `member` is unset when it is unidentified. */
export type CodexCaller =
  "main" | { agentId: string; member: CodexRole | undefined };

export type CodexThreads = ReturnType<typeof createCodexThreads>;

/** Identifies this run's threads for both the event stream and MCP calls. */
export function createCodexThreads(run: LocalSdkRun, codexHome: string) {
  let rootThreadId: string | undefined;
  let announceRoot = () => {};
  const rootStarted = new Promise<void>((resolve) => {
    announceRoot = resolve;
  });
  // Unidentified children stay as undefined so a later prompt can settle them.
  const children = new Map<string, string | undefined>();

  const resolveRole = async (
    childId: string,
    prompt: string | null,
    senderThreadId?: string
  ): Promise<string | undefined> => {
    const known = children.get(childId);
    if (known) return known;
    const nativeName = await resolveCodexChildRole({
      ctx: run,
      codexHome,
      childId,
      expectedParentIds: new Set(
        rootThreadId
          ? [rootThreadId, ...children.keys()]
          : senderThreadId
            ? [senderThreadId]
            : []
      ),
      expectedCwd: run.cwd,
      members: run.members,
      prompt
    });
    children.set(childId, nativeName ?? children.get(childId));
    return children.get(childId);
  };

  return {
    rootStarted(threadId: string) {
      rootThreadId = threadId;
      announceRoot();
    },
    resolveRole,
    /** Codex stamps every tools/call with the thread that issued it. */
    async caller(meta: Record<string, unknown>): Promise<CodexCaller> {
      if (!run.members.length) return "main";
      const agentId = stringValue(meta.threadId);
      if (!agentId)
        return { agentId: UNIDENTIFIED_CODEX_MEMBER, member: undefined };
      await rootStarted;
      if (agentId === rootThreadId) return "main";
      const nativeName = await resolveRole(agentId, null);
      return {
        agentId,
        member: run.members.find((member) => member.nativeName === nativeName)
      };
    }
  };
}
