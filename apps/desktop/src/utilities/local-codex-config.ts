import { randomBytes } from "node:crypto";
import { lstat, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  isMainAgentOnlyToolName,
  MAIN_AGENT_ONLY_TOOL_NAMES
} from "@deepwrite/contracts";
import { record } from "./antigravity-permission";
import type {
  LocalAgentProbe,
  LocalSdkContext,
  LocalSdkRun
} from "./local-agent-sdk";
import type { CodexServer } from "./local-codex-server";

type Overrides = Record<string, string | number | boolean | string[]>;
const restrictedFeatures = [
  "shell_tool",
  "shell_snapshot",
  "unified_exec",
  "code_mode",
  "code_mode_only",
  "code_mode_host",
  "apps",
  "computer_use",
  "browser_use",
  "in_app_browser",
  "view_image",
  "image_generation",
  "plugins",
  "remote_plugin",
  "hooks",
  "skill_mcp_dependency_install",
  "memories",
  "mcp_connection_sharing",
  "in_app_local_automation",
  "goals",
  "workspace_dependencies",
  "tool_suggest",
  "mentions_v2",
  "remote_control",
  "mcp_lazy_stdio_startup",
  "multi_environment_mcp",
  "multi_env_copy_file"
];

// A single set of TOML overrides for config/read and the SDK's exec subprocess.
// Values are TOML scalars or string arrays. Dynamic names must be bare TOML keys.
export const restrictedConfig: Overrides = {
  approval_policy: "never",
  sandbox_mode: "read-only",
  web_search: "disabled",
  allow_login_shell: false,
  project_doc_max_bytes: 0,
  include_apps_instructions: false,
  include_environment_context: false,
  suppress_unstable_features_warning: true,
  // A user notification command can receive the completed turn. Disable it
  // for this child only and verify the effective value via matchesOverrides.
  notify: [],
  "analytics.enabled": false,
  "history.persistence": "none",
  "skills.bundled.enabled": false,
  "skills.include_instructions": false,
  "features.skip_host_skill_discovery": true,
  "agents.enabled": true,
  // multi_agent_v2 redacts collab_tool_call.prompt (null) and omits
  // agents_states/followup tool calls in exec --experimental-json.
  // Keep v1 multi-agent so DeepWrite receives full task prompts and replies.
  "features.multi_agent_v2": false,
  ...Object.fromEntries(
    restrictedFeatures.map((name) => [`features.${name}`, false])
  )
};

type CodexRole = LocalSdkRun["members"][number];

export const UNIDENTIFIED_CODEX_MEMBER = "unidentified_codex_role";

const reservedAgentKeys = new Set([
  "enabled",
  "max_depth",
  "max_threads",
  "max_concurrent_threads_per_session",
  "default_subagent_model",
  "default_subagent_reasoning_effort",
  "job_max_runtime_seconds",
  "interrupt_message",
  UNIDENTIFIED_CODEX_MEMBER
]);

function tomlString(value: string) {
  return JSON.stringify(value);
}

export function codexMemberDisplayName(member: CodexRole) {
  const display = member.description.split(" — ")[0]?.trim();
  return display || member.nativeName;
}

export function formatCodexMemberMapping(members: readonly CodexRole[]) {
  if (!members.length) return "";
  const lines = members.map(
    (member) =>
      `- ${JSON.stringify(codexMemberDisplayName(member))} -> ${member.nativeName}`
  );
  return [
    "Native Codex subagent roles (when delegating by display name or #mention, always pass the exact agent_type on the right):",
    ...lines
  ].join("\n");
}

export const READ_ONLY_CODEX_TOOLS = new Set([
  "list",
  "read",
  "search",
  "graph_list",
  "graph_read",
  "query_book_ranks"
]);

export function isReadOnlyCodexTool(name: string): boolean {
  return READ_ONLY_CODEX_TOOLS.has(name);
}

export function formatCodexRequiredDelegations(
  requiredMembers: readonly CodexRole[]
) {
  if (!requiredMembers.length) return "";
  const lines = requiredMembers.map(
    (member) =>
      `- ${JSON.stringify(codexMemberDisplayName(member))} -> ${member.nativeName}`
  );
  return [
    "Explicitly requested team members for this turn (from #mentions in the user's request; you MUST delegate to each listed member via multi_agent_v1.spawn_agent using the exact agent_type on the right and wait for their completed result via multi_agent_v1.wait_agent before submitting dependent edits; never impersonate or write on their behalf):",
    ...lines
  ].join("\n");
}

export interface CodexRoleBridge {
  serverName: string;
  toolNames: readonly string[];
  command: string;
  args: readonly string[];
  env?: Readonly<Record<string, string>> | undefined;
}

function disabledMemberBridgeConfig(bridge: CodexRoleBridge) {
  return [
    "",
    `[mcp_servers.${bridge.serverName}]`,
    `command = ${tomlString(bridge.command)}`,
    `args = [${bridge.args.map(tomlString).join(", ")}]`,
    "enabled = false",
    "required = false",
    "enabled_tools = []",
    ""
  ].join("\n");
}

// Codex deserializes each role's config_file as a standalone ConfigToml, so any
// [mcp_servers.<name>] override must include the stdio transport (command/args)
// or codex_agent_roles::loader drops the role with `invalid transport`.
function memberBridgeConfig(
  member: CodexRole,
  bridge: CodexRoleBridge | undefined
) {
  if (!bridge) return "";
  if (member.tools === "none") return disabledMemberBridgeConfig(bridge);
  const tools =
    member.tools === "read"
      ? bridge.toolNames.filter(
          (name) => isReadOnlyCodexTool(name) && !isMainAgentOnlyToolName(name)
        )
      : bridge.toolNames.filter((name) => !isMainAgentOnlyToolName(name));
  if (!tools.length) return disabledMemberBridgeConfig(bridge);
  const lines = [
    "",
    `[mcp_servers.${bridge.serverName}]`,
    `command = ${tomlString(bridge.command)}`,
    `args = [${bridge.args.map(tomlString).join(", ")}]`,
    "required = true",
    "enabled = true",
    `enabled_tools = [${tools.map(tomlString).join(", ")}]`,
    "tool_timeout_sec = 90"
  ];
  const envEntries = Object.entries(bridge.env ?? {});
  if (envEntries.length) {
    lines.push("", `[mcp_servers.${bridge.serverName}.env]`);
    for (const [envKey, envValue] of envEntries) {
      lines.push(`${envKey} = ${tomlString(envValue)}`);
    }
  }
  for (const tool of tools) {
    lines.push(
      "",
      `[mcp_servers.${bridge.serverName}.tools.${tool}]`,
      'approval_mode = "approve"'
    );
  }
  lines.push("");
  return lines.join("\n");
}

function roleConfigFile(member: CodexRole, bridge?: CodexRoleBridge) {
  const instructions = [
    "You are a DeepWrite team member.",
    "Complete the task assigned by the parent Codex agent and return the result to that agent.",
    "Do not create or invoke additional subagents.",
    member.tools === "full"
      ? "You may use the available DeepWrite MCP tools when the task requires them, except " +
        MAIN_AGENT_ONLY_TOOL_NAMES.join(", ") +
        ": only the parent agent submits those proposals, so return your findings to it instead."
      : member.tools === "read"
        ? "Use DeepWrite tools only for reading when the task requires them. Do not submit writes."
        : "Work from the assigned task and supplied context without calling DeepWrite tools.",
    member.prompt.trim()
  ]
    .filter(Boolean)
    .join("\n\n");
  return `developer_instructions = ${tomlString(instructions)}\n${memberBridgeConfig(member, bridge)}`;
}

/**
 * Write per-run native Codex role overlays in an isolated temp directory and
 * return `--config` overrides so concurrent runs never share `CODEX_HOME/agents`.
 */
export async function writeCodexAgentRoles(
  tmp: string,
  members: readonly CodexRole[],
  bridge?: CodexRoleBridge
): Promise<{ directory?: string; overrides: Overrides }> {
  if (!members.length) return { overrides: {} };
  const seen = new Set<string>();
  for (const member of members) {
    if (
      !bareName.test(member.nativeName) ||
      reservedAgentKeys.has(member.nativeName) ||
      seen.has(member.nativeName)
    )
      throw new Error("Invalid Codex agent role name.");
    seen.add(member.nativeName);
  }
  if (bridge && !bareName.test(bridge.serverName))
    throw new Error("Invalid DeepWrite tool server name.");
  const directory = await realpath(await mkdtemp(join(tmp, "dw-codex-roles-")));
  const overrides: Overrides = {};
  try {
    for (const member of members) {
      const description = member.description.trim() || member.nativeName;
      const filePath = join(directory, `${member.nativeName}.toml`);
      await writeFile(filePath, roleConfigFile(member, bridge), {
        flag: "wx",
        mode: 0o600
      });
      overrides[`agents.${member.nativeName}.description`] = description;
      overrides[`agents.${member.nativeName}.config_file`] = filePath;
    }
    return { directory, overrides };
  } catch (error) {
    await removeCodexAgentRoles(directory);
    throw error;
  }
}

export async function removeCodexAgentRoles(directory?: string) {
  if (!directory) return;
  await rm(directory, { recursive: true, force: true }).catch(() => undefined);
}

export function codexFlags(config: Overrides) {
  return Object.entries(config).map(
    ([key, value]) => `${key}=${JSON.stringify(value)}`
  );
}

const SINGLE_AGENT_BASE_INSTRUCTIONS =
  "You are a writing assistant in DeepWrite. Follow the supplied role and writing rules. Only use the available DeepWrite tools.";

const TEAM_BASE_INSTRUCTIONS = [
  "You are a writing assistant in DeepWrite. Follow the supplied role and writing rules.",
  "Use the available DeepWrite MCP tools for reading works, editing documents, and submitting proposals.",
  "Use the native Codex multi-agent tools (multi_agent_v1.spawn_agent, multi_agent_v1.send_input, multi_agent_v1.wait_agent) to delegate work to registered team members for this turn.",
  "When the user names or #mentions a team member, you must invoke that member via multi_agent_v1.spawn_agent with the exact mapped agent_type and wait for their real result; never impersonate or write on their behalf.",
  "If delegation is unavailable or fails, report the failure instead of silently replacing the member."
].join(" ");

export function codexBaseInstructions(hasTeamMembers: boolean) {
  return hasTeamMembers
    ? TEAM_BASE_INSTRUCTIONS
    : SINGLE_AGENT_BASE_INSTRUCTIONS;
}

// apply_patch comes from model metadata even when the shell feature is off.
// Pin a text-only descriptor for the already verified model. This is never
// used for discovering the account's models or deciding access.
export async function writeCodexCatalog(
  tmp: string,
  model: LocalAgentProbe["models"][number],
  options?: { hasTeamMembers?: boolean }
) {
  const path = join(tmp, `dw-codex-${randomBytes(16).toString("hex")}.json`);
  const descriptor = {
    slug: model.id,
    display_name: model.id,
    description: "DeepWrite",
    base_instructions: codexBaseInstructions(Boolean(options?.hasTeamMembers)),
    default_reasoning_level: model.defaultThoughtLevel ?? null,
    supported_reasoning_levels: model.thoughtLevels.map(({ id }) => ({
      effort: id,
      description: id
    })),
    visibility: "list",
    priority: 1,
    supported_in_api: true,
    input_modalities: ["text"],
    shell_type: "disabled",
    apply_patch_tool_type: null,
    experimental_supported_tools: [],
    supports_search_tool: false,
    supports_parallel_tool_calls: false,
    supports_reasoning_summaries: false,
    support_verbosity: false,
    truncation_policy: { mode: "tokens", limit: 10000 }
  };
  await writeFile(path, JSON.stringify({ models: [descriptor] }), {
    flag: "wx",
    mode: 0o600
  });
  return path;
}

const bareName = /^[a-zA-Z0-9_-]{1,128}$/u;
export function codexBridgeConfig(
  run: LocalSdkRun,
  name: string,
  bridge: { endpoint: string; tokenFile: string }
): Overrides {
  const names = run.tools.map((tool) => tool.name);
  if (
    !names.every((tool) => bareName.test(tool)) ||
    new Set(names).size !== names.length
  )
    throw new Error("Invalid DeepWrite tool list.");
  const key = `mcp_servers.${name}`;
  return {
    [`${key}.command`]: run.bridgeCommand,
    [`${key}.args`]: [run.bridgeEntry],
    [`${key}.env.ELECTRON_RUN_AS_NODE`]: "1",
    [`${key}.env.DEEPWRITE_AG_MCP_SOCKET`]: bridge.endpoint,
    [`${key}.env.DEEPWRITE_AG_MCP_TOKEN_FILE`]: bridge.tokenFile,
    [`${key}.required`]: true,
    [`${key}.enabled`]: true,
    [`${key}.enabled_tools`]: names,
    [`${key}.tool_timeout_sec`]: 90,
    ...Object.fromEntries(
      names.map((tool) => [`${key}.tools.${tool}.approval_mode`, "approve"])
    )
  };
}

async function hasGlobalInstructions(home: string) {
  // project_doc_max_bytes=0 only skips project docs. Codex still injects its
  // global AGENTS files, even when instructions or model_instructions_file is set.
  for (const file of ["AGENTS.override.md", "AGENTS.md"]) {
    try {
      const entry = await lstat(join(home, file));
      // An empty regular file contains no global instructions.
      if (!entry.isFile() || entry.size !== 0) return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return true;
    }
  }
  return false;
}

function matchesOverrides(
  config: Record<string, unknown>,
  expected: Overrides
) {
  return Object.entries(expected).every(([key, value]) => {
    const found = key
      .split(".")
      .reduce<unknown>((item, part) => record(item)[part], config);
    return JSON.stringify(found) === JSON.stringify(value);
  });
}

// null means we cannot prove isolation. Otherwise return the explicit opt-outs
// required for inherited MCP servers (overrides merge rather than replace).
export async function checkCodexConfig(
  ctx: LocalSdkContext,
  server: CodexServer,
  expected: Overrides
): Promise<Overrides | null> {
  const view = await server.request("config/read", {
    cwd: ctx.cwd,
    includeLayers: true
  });
  const { requirements } = await server.request("configRequirements/read");
  const config = record(view.config);
  const home = ctx.env.CODEX_HOME;
  if (
    requirements !== null ||
    !Array.isArray(view.layers) ||
    view.layers.some((item) => {
      const layer = record(item);
      const type = record(layer.name).type;
      return (
        !layer.disabledReason &&
        !["sessionFlags", "user", "system", "packagedDefaults"].includes(
          String(type)
        )
      );
    }) ||
    !matchesOverrides(config, expected) ||
    (home && (await realpath(home)) !== (await realpath(server.home))) ||
    (await hasGlobalInstructions(server.home)) ||
    (config.model_provider != null && config.model_provider !== "openai") ||
    (config.chatgpt_base_url != null &&
      !/^https:\/\/chatgpt\.com\/backend-api\/?$/u.test(
        String(config.chatgpt_base_url)
      )) ||
    (config.openai_base_url != null &&
      !/^https:\/\/api\.openai\.com\/v1\/?$/u.test(
        String(config.openai_base_url)
      )) ||
    record(config.model_providers).openai !== undefined ||
    (config.model_catalog_json != null &&
      config.model_catalog_json !== expected.model_catalog_json) ||
    [
      "developer_instructions",
      "instructions",
      "model_instructions_file",
      "compact_prompt",
      "experimental_compact_prompt_file",
      "profile",
      "otel",
      "orchestrator",
      "experimental_thread_store_endpoint",
      "default_permissions",
      "additional_directories"
    ].some((key) => config[key] != null)
  )
    return null;

  if (
    !config.mcp_servers ||
    typeof config.mcp_servers !== "object" ||
    Array.isArray(config.mcp_servers)
  )
    return null;
  const disabled: Overrides = {};
  for (const [name, entry] of Object.entries(config.mcp_servers)) {
    if (!bareName.test(name)) return null;
    const key = `mcp_servers.${name}.enabled`;
    if (expected[key] === undefined) disabled[key] = false;
    else if (record(entry).enabled !== expected[key]) return null;
  }
  return disabled;
}
