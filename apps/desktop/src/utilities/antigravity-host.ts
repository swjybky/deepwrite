import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { ExternalAgentRuntime } from "@deepwrite/contracts";
import { AcpConnection, closeAntigravityConnections } from "./antigravity-acp";
import { readMappingFiles } from "./antigravity-mapping";
import {
  mcpText,
  openAntigravityMcp,
  type AntigravityMcpTool
} from "./antigravity-mcp";
import { prepareAntigravityToolDirectory } from "./antigravity-tool-config";
import { AGENT_DIRECTORIES, mappedPathAgent } from "./work-mapping-layout";

type Runtime = Extract<ExternalAgentRuntime, { provider: "antigravity" }>;

/** What a running turn does with the process it borrowed. */
export interface AntigravityTurn {
  call: Parameters<typeof openAntigravityMcp>[0]["call"];
  onUpdate: NonNullable<AcpConnection["onUpdate"]>;
  onPermission: NonNullable<AcpConnection["onPermission"]>;
}

export interface AntigravityHost {
  readonly key: string;
  readonly workId: string;
  readonly acp: AcpConnection;
  /** Set while a turn owns the process. */
  turn: AntigravityTurn | undefined;
  /** The native session this process already has open. */
  sessionId: string | undefined;
  /** Whether an earlier turn finished in this process. */
  reused: boolean;
  close(): Promise<void>;
}

// A new process spends seconds signing in before its first session. An idle
// one holds about 200 MB, so only the works in current use keep theirs.
const IDLE_TIMEOUT = 15 * 60_000;
const MAX_IDLE = 2;
/** Oldest first. */
const idle = new Map<AntigravityHost, NodeJS.Timeout>();

function takeIdle(host: AntigravityHost) {
  clearTimeout(idle.get(host));
  return idle.delete(host);
}

/**
 * Antigravity shares the rules of every folder it has opened between all its
 * sessions, so a process never serves a second work. It rereads rules on each
 * turn, but asks for the tools only once.
 */
async function hostKey(launch: Runtime, tools: readonly AntigravityMcpTool[]) {
  const rules = `${AGENT_DIRECTORIES.antigravity}/rules/`;
  const mapped = await readMappingFiles(
    join(launch.cwd, ".deepwrite", "manifest.json"),
    launch.workId
  ).then(
    (files) =>
      files
        .filter(
          ({ path }) =>
            mappedPathAgent(path) === "antigravity" && !path.startsWith(rules)
        )
        .map(({ path, sha256 }) => [path, sha256]),
    () => randomUUID()
  );
  const program = await stat(launch.executable).then(
    ({ size, mtimeMs }) => [size, mtimeMs],
    () => undefined
  );
  return JSON.stringify([
    launch.workId,
    launch.cwd,
    launch.home,
    launch.tmp,
    launch.isolated,
    launch.proxyUrl,
    launch.useSystemProxy,
    launch.executable,
    program,
    launch.bridgeCommand,
    launch.bridgeEntry,
    mapped,
    tools
  ]);
}

async function openHost(
  key: string,
  launch: Runtime,
  tools: readonly AntigravityMcpTool[]
): Promise<AntigravityHost> {
  const lifecycle = new AbortController();
  const opened: { host?: AntigravityHost; acp?: AcpConnection } = {};
  let closing: Promise<void> | undefined;
  const mcp = await openAntigravityMcp({
    tmp: launch.tmp,
    tools,
    signal: lifecycle.signal,
    call: (...args) =>
      opened.host?.turn?.call(...args) ??
      Promise.resolve(mcpText("No DeepWrite turn is active.", true))
  });
  const close = () =>
    (closing ??= (async () => {
      if (opened.host) takeIdle(opened.host);
      lifecycle.abort();
      try {
        await mcp.close();
      } catch (error) {
        console.warn("Antigravity MCP cleanup failed", error);
      }
      await opened.acp?.close();
    })());
  try {
    opened.acp = new AcpConnection(launch, {
      toolDirectory: await prepareAntigravityToolDirectory(launch),
      env: {
        DEEPWRITE_AG_MCP_SOCKET: mcp.endpoint,
        DEEPWRITE_AG_MCP_TOKEN_FILE: mcp.tokenFile
      }
    });
  } catch (error) {
    await close();
    throw error;
  }
  const { acp } = opened;
  const host: AntigravityHost = {
    key,
    workId: launch.workId,
    acp,
    turn: undefined,
    sessionId: undefined,
    reused: false,
    close
  };
  opened.host = host;
  acp.onUpdate = (params) => host.turn?.onUpdate(params);
  acp.onPermission = (params) =>
    host.turn?.onPermission(params) ??
    Promise.resolve({ outcome: { outcome: "cancelled" } });
  acp.onClose = () => void close();
  return host;
}

/** Hands out a process no other turn is using. The caller must release it. */
export async function acquireAntigravityHost(
  launch: Runtime,
  tools: readonly AntigravityMcpTool[]
): Promise<AntigravityHost> {
  const key = await hostKey(launch, tools);
  let found: AntigravityHost | undefined;
  for (const host of [...idle.keys()].reverse()) {
    if (host.workId !== launch.workId) continue;
    if (host.key !== key) void host.close();
    else if (!found && takeIdle(host)) found = host;
  }
  return found ?? openHost(key, launch, tools);
}

export async function releaseAntigravityHost(
  host: AntigravityHost,
  keep: boolean
) {
  host.turn = undefined;
  if (!keep || host.acp.isClosed) return host.close();
  host.reused = true;
  const timer = setTimeout(() => void host.close(), IDLE_TIMEOUT);
  timer.unref();
  idle.set(host, timer);
  for (const oldest of [...idle.keys()].slice(0, -MAX_IDLE))
    void oldest.close();
}

/** For account and program changes, which an open process would not notice. */
export async function closeIdleAntigravityHosts() {
  await Promise.all([...idle.keys()].map((host) => host.close()));
}

export async function closeAntigravity() {
  await closeIdleAntigravityHosts();
  await closeAntigravityConnections();
}
