import { randomBytes } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  realpath,
  rmdir,
  unlink,
  writeFile
} from "node:fs/promises";
import { join } from "node:path";
import { MAIN_AGENT_ONLY_TOOL_NAMES } from "@deepwrite/contracts";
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
  "features.multi_agent_v2": true,
  ...Object.fromEntries(
    restrictedFeatures.map((name) => [`features.${name}`, false])
  )
};

type CodexRole = LocalSdkRun["members"][number];

function tomlString(value: string) {
  return JSON.stringify(value);
}

function roleFile(member: CodexRole) {
  const description = member.description.trim() || member.nativeName;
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
  return [
    `name = ${tomlString(member.nativeName)}`,
    `description = ${tomlString(description)}`,
    `developer_instructions = ${tomlString(instructions)}`,
    ""
  ].join("\n");
}

/** Write the per-run native Codex roles in the isolated Codex home. */
export async function writeCodexAgentRoles(
  home: string,
  members: readonly CodexRole[]
) {
  const directory = join(home, "agents");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".toml"))
      await unlink(join(directory, entry.name));
  }
  for (const member of members) {
    if (!bareName.test(member.nativeName))
      throw new Error("Invalid Codex agent role name.");
    await writeFile(
      join(directory, `${member.nativeName}.toml`),
      roleFile(member),
      {
        flag: "wx",
        mode: 0o600
      }
    );
  }
  return directory;
}

export async function removeCodexAgentRoles(home: string) {
  const directory = join(home, "agents");
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(
    () => []
  )) {
    if (entry.isFile() && entry.name.endsWith(".toml"))
      await unlink(join(directory, entry.name)).catch(() => undefined);
  }
  await rmdir(directory).catch(() => undefined);
}

export function codexFlags(config: Overrides) {
  return Object.entries(config).map(
    ([key, value]) => `${key}=${JSON.stringify(value)}`
  );
}

// apply_patch comes from model metadata even when the shell feature is off.
// Pin a text-only descriptor for the already verified model. This is never
// used for discovering the account's models or deciding access.
export async function writeCodexCatalog(
  tmp: string,
  model: LocalAgentProbe["models"][number]
) {
  const path = join(tmp, `dw-codex-${randomBytes(16).toString("hex")}.json`);
  const descriptor = {
    slug: model.id,
    display_name: model.id,
    description: "DeepWrite",
    base_instructions:
      "You are a writing assistant in DeepWrite. Follow the supplied role and writing rules. Only use the available DeepWrite tools.",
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
