import { delimiter, isAbsolute, join } from "node:path";
import { homedir } from "node:os";
import {
  createAntigravityProcessEnvironment,
  type LocalAgentProvider
} from "@deepwrite/contracts";

export function localProgramDirectories(base = process.env, home = homedir()) {
  const dirs = [
    ...(base.PATH ?? "").split(delimiter),
    join(home, ".local", "bin"),
    join(home, ".local", "node", "bin"),
    ...(process.platform === "win32"
      ? [
          join(base.APPDATA || join(home, "AppData", "Roaming"), "npm"),
          join(base.ProgramFiles || "C:\\Program Files", "nodejs")
        ]
      : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"])
  ];
  return [
    ...new Set(
      dirs.filter(
        (dir) =>
          isAbsolute(dir) &&
          dir !== process.cwd() &&
          !/[.]app[\\/]Contents[\\/]|[\\/](?:node_modules|[.]deepwrite|works)[\\/]/iu.test(
            dir
          )
      )
    )
  ];
}

// Pass only the selected CLI's own login environment. No shell startup files,
// process-wide SDK overrides, secrets from other providers or Electron flags.
export function localAgentEnv(
  tmp: string,
  provider?: LocalAgentProvider,
  proxyUrl?: string,
  base = process.env,
  isolatedHome?: string
) {
  const keys = [
    "HOME",
    "USER",
    "LOGNAME",
    "LANG",
    "LC_ALL",
    "USERPROFILE",
    "HOMEDRIVE",
    "HOMEPATH",
    "APPDATA",
    "LOCALAPPDATA",
    "SystemRoot",
    "WINDIR",
    "COMSPEC",
    "PATHEXT",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_RUNTIME_DIR",
    "DBUS_SESSION_BUS_ADDRESS",
    "NO_PROXY"
  ];
  if (provider === "codex")
    keys.push(
      "CODEX_HOME",
      "OPENAI_API_KEY",
      "CODEX_API_KEY",
      "OPENAI_BASE_URL",
      "CODEX_BASE_URL"
    );
  if (provider === "claude-code")
    keys.push(
      "CLAUDE_CONFIG_DIR",
      "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
      "ANTHROPIC_API_KEY",
      "ANTHROPIC_BASE_URL",
      "ANTHROPIC_AUTH_TOKEN",
      "CLAUDE_CODE_OAUTH_TOKEN",
      "CLAUDE_CODE_USE_BEDROCK",
      "CLAUDE_CODE_USE_VERTEX",
      "CLAUDE_CODE_USE_FOUNDRY"
    );
  if (provider === "claude-code") {
    keys.push(
      "ANTHROPIC_BEDROCK_BASE_URL",
      "ANTHROPIC_VERTEX_BASE_URL",
      "ANTHROPIC_FOUNDRY_BASE_URL",
      "ANTHROPIC_FOUNDRY_AUTH_TOKEN"
    );
    if (base.CLAUDE_CODE_USE_BEDROCK === "1")
      keys.push("AWS_REGION", "AWS_BEARER_TOKEN_BEDROCK");
    if (base.CLAUDE_CODE_USE_FOUNDRY === "1")
      keys.push("ANTHROPIC_FOUNDRY_API_KEY", "ANTHROPIC_FOUNDRY_RESOURCE");
  }
  const env = createAntigravityProcessEnvironment(
    {
      ...Object.fromEntries(
        keys.filter((key) => base[key]).map((key) => [key, base[key]])
      ),
      PATH: localProgramDirectories(base).join(delimiter)
    },
    tmp,
    process.platform === "win32",
    proxyUrl
  );
  if (provider === "codex" && isolatedHome) env.CODEX_HOME = isolatedHome;
  delete env.AGY_CLI_DISABLE_AUTO_UPDATE;
  return env as Record<string, string>;
}
