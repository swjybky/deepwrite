import { lstat, readdir, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import {
  canonicalWritingToolName,
  isMainAgentOnlyToolName,
  MAIN_AGENT_ONLY_TOOL_DENIAL
} from "@deepwrite/contracts";
import {
  AGENT_DIRECTORIES,
  mappedPathAgent,
  MATERIAL_DIRECTORY
} from "./work-mapping-layout";

export const DW_MCP_TOOL_PREFIX = "mcp_deepwrite_";
const DW_MCP_WORK_TOOL_PREFIX = "mcp_deepwrite_work_";
const DW_MCP_SERVERS = new Set(["deepwrite", "deepwrite_work"]);

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function normalizedArguments(raw: unknown): Record<string, unknown> {
  const args = { ...record(raw) };
  delete args.toolSummary;
  return args;
}

/**
 * AGENTS.md, Distilled Experience, and Mystery board_spec belong to the main
 * agent. Short, script, WeMedia, academic, and mystery tools use kind; long
 * tools address AGENTS.md and manual_revision by id.
 */
export function isWritingContextEdit(name: string, raw: unknown) {
  if (canonicalWritingToolName(name) !== "edit") return false;
  const { id, kind } = record(raw);
  return (
    kind === "agents_md" ||
    kind === "manual_revision" ||
    kind === "board_spec" ||
    (typeof id === "string" &&
      /^(?:agents[_.-]md|manual_revision.*)$/iu.test(id.trim()))
  );
}

export function permitKey(name: string, args: unknown) {
  return `${name}:${JSON.stringify(
    normalizedArguments(args),
    (_key, value: unknown) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(record(value)).sort(([a], [b]) =>
              a < b ? -1 : a > b ? 1 : 0
            )
          )
        : value
  )}`;
}

function inputPaths(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(inputPaths);
  return Object.entries(record(value)).flatMap(([key, item]) => {
    const field = key.toLowerCase().replace(/_/gu, "");
    if (
      /^(?:path|paths|file|files|filepaths?|(?:absolute|relative|source|target|destination|old|new)(?:file)?paths?|cwd|dir|directory|workingdirectory|targetdirectory|searchdirectory|searchpath)$/u.test(
        field
      )
    ) {
      return Array.isArray(item) ? item : [item];
    }
    return inputPaths(item);
  });
}

async function checkedPath(root: string, path: unknown, write: boolean) {
  if (
    typeof path !== "string" ||
    !path ||
    /[\0*?[\]{}]/u.test(path) ||
    path.split(/[\\/]/u).includes("..")
  )
    return false;
  if (process.platform !== "win32" && path.includes("\\")) return false;
  const destination = resolve(root, path);
  const local = relative(root, destination);
  if (isAbsolute(local) || local === ".." || local.startsWith(`..${sep}`))
    return false;
  const parts = local ? local.split(sep) : [];
  if (
    parts.some(
      (part) =>
        /[:\0]/u.test(part) ||
        (process.platform === "win32" && /[ .]$/u.test(part))
    )
  )
    return false;
  const isMaterialIndex =
    process.platform === "win32"
      ? local.toLowerCase() === `${MATERIAL_DIRECTORY}${sep}index.md`
      : local === `${MATERIAL_DIRECTORY}${sep}INDEX.md`;
  const agent = mappedPathAgent(local.replaceAll("\\", "/"));
  // Each agent works from its own folder only.
  if (agent && agent !== "antigravity") return false;
  if (
    write &&
    (isMaterialIndex ||
      !(
        local.startsWith(`${MATERIAL_DIRECTORY}${sep}`) ||
        local.startsWith(`${AGENT_DIRECTORIES.antigravity}${sep}skills${sep}`)
      ))
  )
    return false;
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = resolve(current, part);
    try {
      const stat = await lstat(current);
      if (
        stat.isSymbolicLink() ||
        (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1))
      )
        return false;
      if (index !== parts.length - 1 && !stat.isDirectory()) return false;
      if ((await realpath(current)) !== current) return false;
    } catch (error) {
      return write && (error as NodeJS.ErrnoException).code === "ENOENT";
    }
  }
  return true;
}

async function safeTree(
  path: string,
  remaining: { entries: number }
): Promise<boolean> {
  if (--remaining.entries < 0) return false;
  const stat = await lstat(path);
  if (stat.isSymbolicLink()) return false;
  if (!stat.isDirectory()) return stat.isFile() && stat.nlink === 1;
  for (const name of await readdir(path)) {
    if (!(await safeTree(resolve(path, name), remaining))) return false;
  }
  return true;
}

function field(value: Record<string, unknown>, names: readonly string[]) {
  const entry = Object.entries(value).find(([key]) =>
    names.includes(key.toLowerCase().replace(/_/gu, ""))
  );
  return entry?.[1];
}

/**
 * The DeepWrite tool behind a permission request: the main agent calls
 * `mcp_deepwrite_<tool>` directly, while subagents go through the native
 * `call_mcp_tool` dispatcher, which names the server and tool in its input.
 */
export function deepwriteMcpCall(
  rawTool: unknown
): { name: string; args: unknown } | undefined {
  const tool = record(rawTool);
  const name = typeof tool.name === "string" ? tool.name : "";
  const input = tool.rawInput ?? tool.args;
  if (name.startsWith(DW_MCP_WORK_TOOL_PREFIX))
    return tool.kind === "other"
      ? {
          name: canonicalWritingToolName(
            name.slice(DW_MCP_WORK_TOOL_PREFIX.length)
          ),
          args: input
        }
      : undefined;
  if (name.startsWith(DW_MCP_TOOL_PREFIX))
    return tool.kind === "other"
      ? {
          name: canonicalWritingToolName(name.slice(DW_MCP_TOOL_PREFIX.length)),
          args: input
        }
      : undefined;
  if (name !== "call_mcp_tool") return undefined;
  const call = record(input);
  const server = field(call, ["servername", "server"]);
  const toolName = field(call, ["toolname", "tool"]);
  let args: unknown = field(call, ["arguments", "args", "input"]) ?? {};
  if (typeof args === "string") {
    try {
      args = JSON.parse(args) as unknown;
    } catch {
      return undefined;
    }
  }
  return typeof server === "string" &&
    DW_MCP_SERVERS.has(server) &&
    typeof toolName === "string"
    ? { name: canonicalWritingToolName(toolName), args }
    : undefined;
}

function isMappedHostAgentsMdPath(root: string, path: unknown): boolean {
  if (typeof path !== "string" || !path || path.split(/[\\/]/u).includes(".."))
    return false;
  const local = relative(root, resolve(root, path));
  return local.toLowerCase() === "agents.md";
}

export async function antigravityPermissionReason(
  cwd: string,
  rawTool: unknown,
  activeMcpTools: ReadonlySet<string>
): Promise<string | undefined> {
  const tool = record(rawTool);
  const name = typeof tool.name === "string" ? tool.name : "";
  if (name.startsWith(DW_MCP_TOOL_PREFIX) || name === "call_mcp_tool") {
    const call = deepwriteMcpCall(tool);
    // In Antigravity ACP, subagent tool calls always carry "<childConversationId>:<callId>";
    // missing or empty toolCallId fails closed as a member call.
    const fromMember =
      typeof tool.toolCallId !== "string" ||
      !tool.toolCallId ||
      tool.toolCallId.includes(":");
    if (call && fromMember && isWritingContextEdit(call.name, call.args))
      return "Only the main agent can edit AGENTS.md or Distilled Experience.";
    if (call && fromMember && isMainAgentOnlyToolName(call.name))
      return MAIN_AGENT_ONLY_TOOL_DENIAL;
    return call && activeMcpTools.has(`${DW_MCP_TOOL_PREFIX}${call.name}`)
      ? undefined
      : "Tool not permitted";
  }
  if (
    name === "run_command" ||
    (tool.kind !== "read" && tool.kind !== "search" && tool.kind !== "edit")
  )
    return "Tool not permitted";
  const locations = Array.isArray(tool.locations)
    ? tool.locations.map((item) => record(item).path)
    : [];
  const paths = [
    ...new Set([
      ...locations,
      ...inputPaths(tool.rawInput),
      ...inputPaths(tool.args)
    ])
  ];
  if (!paths.length) return "No verifiable path";
  try {
    const root = await realpath(cwd);
    if (root !== cwd) return "Invalid mapping directory";
    for (const path of paths) {
      if (!(await checkedPath(root, path, tool.kind === "edit"))) {
        if (tool.kind === "edit" && isMappedHostAgentsMdPath(root, path)) {
          return "Cannot edit the mapped host AGENTS.md file directly; use the deepwrite MCP read/edit tools with agents_md to update work instructions.";
        }
        return "Path outside the allowed mapping area";
      }
      if (
        tool.kind !== "edit" &&
        typeof path === "string" &&
        !(await safeTree(resolve(root, path), { entries: 20_000 }))
      )
        return "Path contains unverified entries";
    }
    return undefined;
  } catch {
    return "Could not verify mapping path";
  }
}

export function permissionOutcome(options: unknown, allow: boolean) {
  const choice = Array.isArray(options)
    ? options
        .map(record)
        .find(({ kind }) => kind === (allow ? "allow_once" : "reject_once"))
    : undefined;
  return typeof choice?.optionId === "string"
    ? { outcome: { outcome: "selected", optionId: choice.optionId } }
    : { outcome: { outcome: "cancelled" } };
}
