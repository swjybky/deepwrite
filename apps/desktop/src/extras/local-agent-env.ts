import { readdirSync, readFileSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join, resolve, sep } from "node:path";
import { homedir } from "node:os";
import {
  createAntigravityProcessEnvironment,
  type LocalAgentProvider
} from "@deepwrite/contracts";

function validAbsolute(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && isAbsolute(trimmed) ? trimmed : undefined;
}

function isExistingDirectory(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function compareSemverDesc(a: string, b: string): number {
  const parse = (value: string) => {
    const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/u.exec(value);
    if (!match) return undefined;
    return [
      Number(match[1]),
      Number(match[2] ?? 0),
      Number(match[3] ?? 0)
    ] as const;
  };
  const pa = parse(a);
  const pb = parse(b);
  if (pa && pb) {
    const diff = pb[0] - pa[0] || pb[1] - pa[1] || pb[2] - pa[2];
    if (diff !== 0) return diff;
  } else if (pa) {
    return -1;
  } else if (pb) {
    return 1;
  }
  return b.localeCompare(a);
}

function readDirectoryNames(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function listVersionDirs(
  parent: string,
  toBin: (versionDir: string) => string,
  filter?: (name: string) => boolean
): string[] {
  const names = readDirectoryNames(parent)
    .filter((name) => (filter ? filter(name) : true))
    .sort(compareSemverDesc);
  const dirs: string[] = [];
  for (const name of names) {
    const binDir = toBin(join(parent, name));
    if (isExistingDirectory(binDir)) dirs.push(binDir);
  }
  return dirs;
}

function resolveNvmDefaultVersion(
  nvmDir: string,
  versions: string[]
): string | undefined {
  if (!versions.length) return undefined;
  const aliasRoot = resolve(nvmDir, "alias");
  const visited = new Set<string>();
  let alias = "default";
  for (let hop = 0; hop < 8; hop++) {
    if (visited.has(alias)) return undefined;
    visited.add(alias);
    if (!/^[a-z0-9._/*-]+$/iu.test(alias)) return undefined;
    const segments = alias.split("/");
    if (segments.some((seg) => !seg || seg === "." || seg === ".."))
      return undefined;
    const aliasPath = resolve(aliasRoot, ...segments);
    if (!aliasPath.startsWith(aliasRoot + sep)) return undefined;
    let target: string;
    try {
      target = readFileSync(aliasPath, "utf8").trim();
    } catch {
      return undefined;
    }
    if (!target) return undefined;
    if (target === "node" || target === "stable") return versions[0];
    const exact = versions.find((v) => v === target || v === "v" + target);
    if (exact) return exact;
    const normalized = target.startsWith("v") ? target : "v" + target;
    const prefix = versions.find((v) => v.startsWith(normalized + "."));
    if (prefix) return prefix;
    alias = target;
  }
  return undefined;
}

function nvmPosixDirectories(nvmDir: string): string[] {
  const dirs: string[] = [];
  const currentBin = join(nvmDir, "current", "bin");
  if (isExistingDirectory(currentBin)) dirs.push(currentBin);
  const versionsRoot = join(nvmDir, "versions", "node");
  const versions = readDirectoryNames(versionsRoot).sort(compareSemverDesc);
  const defaultVersion = resolveNvmDefaultVersion(nvmDir, versions);
  const ordered = defaultVersion
    ? [defaultVersion, ...versions.filter((v) => v !== defaultVersion)]
    : versions;
  for (const version of ordered) {
    const binDir = join(versionsRoot, version, "bin");
    if (isExistingDirectory(binDir)) dirs.push(binDir);
  }
  return dirs;
}

function readNpmrcPrefix(home: string): string | undefined {
  let content: string;
  try {
    content = readFileSync(join(home, ".npmrc"), "utf8");
  } catch {
    return undefined;
  }
  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const match = /^prefix\s*=\s*(.+)$/u.exec(line);
    if (!match?.[1]) continue;
    let value = match[1].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1).trim();
    }
    if (value === "~") value = home;
    else if (value.startsWith("~/") || value.startsWith("~\\"))
      value = join(home, value.slice(2));
    else if (value.includes("${HOME}"))
      value = value.replaceAll("${HOME}", home);
    const absolute = validAbsolute(value);
    if (absolute) return absolute;
  }
  return undefined;
}

function uniqueExistingRoots(candidates: (string | undefined)[]): string[] {
  const seen = new Set<string>();
  const roots: string[] = [];
  for (const candidate of candidates) {
    const absolute = validAbsolute(candidate);
    if (!absolute || seen.has(absolute) || !isExistingDirectory(absolute))
      continue;
    seen.add(absolute);
    roots.push(absolute);
  }
  return roots;
}

function nodeManagerDirectories(
  base: NodeJS.ProcessEnv,
  home: string,
  platform: NodeJS.Platform
): string[] {
  const dirs: string[] = [];
  const pushIfDir = (candidate: string | undefined) => {
    const absolute = validAbsolute(candidate);
    if (absolute && isExistingDirectory(absolute)) dirs.push(absolute);
  };

  if (platform === "win32") {
    const appData =
      validAbsolute(base.APPDATA) ?? join(home, "AppData", "Roaming");
    const localAppData =
      validAbsolute(base.LOCALAPPDATA) ?? join(home, "AppData", "Local");

    pushIfDir(base.NVM_SYMLINK);
    for (const nvmHome of uniqueExistingRoots([
      base.NVM_HOME,
      join(appData, "nvm"),
      join(localAppData, "nvm")
    ])) {
      dirs.push(
        ...listVersionDirs(
          nvmHome,
          (versionDir) => versionDir,
          (name) => /^v?\d+/u.test(name)
        )
      );
    }

    pushIfDir(base.FNM_MULTISHELL_PATH);
    for (const fnmDir of uniqueExistingRoots([
      base.FNM_DIR,
      join(appData, "fnm"),
      join(localAppData, "fnm"),
      join(home, ".fnm")
    ])) {
      pushIfDir(join(fnmDir, "aliases", "default"));
      dirs.push(
        ...listVersionDirs(join(fnmDir, "node-versions"), (versionDir) =>
          join(versionDir, "installation")
        )
      );
    }

    for (const voltaHome of uniqueExistingRoots([
      base.VOLTA_HOME,
      join(localAppData, "Volta"),
      join(home, ".volta")
    ])) {
      pushIfDir(join(voltaHome, "bin"));
    }

    for (const miseDir of uniqueExistingRoots([
      base.MISE_DATA_DIR,
      join(localAppData, "mise")
    ])) {
      dirs.push(
        ...listVersionDirs(
          join(miseDir, "installs", "node"),
          (versionDir) => versionDir
        )
      );
      pushIfDir(join(miseDir, "shims"));
    }

    for (const pnpmHome of uniqueExistingRoots([
      base.PNPM_HOME,
      join(localAppData, "pnpm")
    ])) {
      pushIfDir(join(pnpmHome, "bin"));
      pushIfDir(pnpmHome);
    }

    for (const npmPrefix of [
      base.NPM_CONFIG_PREFIX,
      base.npm_config_prefix,
      readNpmrcPrefix(home)
    ]) {
      pushIfDir(npmPrefix);
    }

    for (const bunRoot of uniqueExistingRoots([
      base.BUN_INSTALL,
      join(home, ".bun")
    ])) {
      pushIfDir(join(bunRoot, "bin"));
    }

    for (const scoopRoot of uniqueExistingRoots([
      base.SCOOP,
      join(home, "scoop")
    ])) {
      pushIfDir(join(scoopRoot, "shims"));
    }

    return dirs;
  }

  const xdgConfigHome =
    validAbsolute(base.XDG_CONFIG_HOME) ?? join(home, ".config");
  const xdgDataHome =
    validAbsolute(base.XDG_DATA_HOME) ?? join(home, ".local", "share");

  for (const nvmDir of uniqueExistingRoots([
    base.NVM_DIR,
    join(home, ".nvm"),
    join(xdgConfigHome, "nvm")
  ])) {
    dirs.push(...nvmPosixDirectories(nvmDir));
  }

  const fnmMultishell = validAbsolute(base.FNM_MULTISHELL_PATH);
  if (fnmMultishell) pushIfDir(join(fnmMultishell, "bin"));
  for (const fnmDir of uniqueExistingRoots([
    base.FNM_DIR,
    ...(platform === "darwin"
      ? [join(home, "Library", "Application Support", "fnm")]
      : []),
    join(xdgDataHome, "fnm"),
    join(home, ".fnm")
  ])) {
    pushIfDir(join(fnmDir, "aliases", "default", "bin"));
    dirs.push(
      ...listVersionDirs(join(fnmDir, "node-versions"), (versionDir) =>
        join(versionDir, "installation", "bin")
      )
    );
  }

  for (const voltaHome of uniqueExistingRoots([
    base.VOLTA_HOME,
    join(home, ".volta")
  ])) {
    pushIfDir(join(voltaHome, "bin"));
  }

  for (const miseDir of uniqueExistingRoots([
    base.MISE_DATA_DIR,
    join(xdgDataHome, "mise")
  ])) {
    dirs.push(
      ...listVersionDirs(join(miseDir, "installs", "node"), (versionDir) =>
        join(versionDir, "bin")
      )
    );
    pushIfDir(join(miseDir, "shims"));
  }

  for (const asdfDir of uniqueExistingRoots([
    base.ASDF_DATA_DIR,
    base.ASDF_DIR,
    join(home, ".asdf")
  ])) {
    dirs.push(
      ...listVersionDirs(join(asdfDir, "installs", "nodejs"), (versionDir) =>
        join(versionDir, "bin")
      )
    );
    pushIfDir(join(asdfDir, "shims"));
  }

  for (const nodenvRoot of uniqueExistingRoots([
    base.NODENV_ROOT,
    join(home, ".nodenv")
  ])) {
    dirs.push(
      ...listVersionDirs(join(nodenvRoot, "versions"), (versionDir) =>
        join(versionDir, "bin")
      )
    );
  }

  for (const nPrefix of uniqueExistingRoots([base.N_PREFIX, join(home, "n")])) {
    pushIfDir(join(nPrefix, "bin"));
  }

  for (const pnpmHome of uniqueExistingRoots([
    base.PNPM_HOME,
    platform === "darwin"
      ? join(home, "Library", "pnpm")
      : join(xdgDataHome, "pnpm")
  ])) {
    pushIfDir(join(pnpmHome, "bin"));
    pushIfDir(pnpmHome);
  }

  for (const npmPrefix of [
    base.NPM_CONFIG_PREFIX,
    base.npm_config_prefix,
    readNpmrcPrefix(home)
  ]) {
    const absolute = validAbsolute(npmPrefix);
    if (absolute) pushIfDir(join(absolute, "bin"));
  }
  pushIfDir(join(home, ".npm-global", "bin"));
  pushIfDir(join(home, ".npm-packages", "bin"));
  pushIfDir(join(home, ".yarn", "bin"));

  for (const bunRoot of uniqueExistingRoots([
    base.BUN_INSTALL,
    join(home, ".bun")
  ])) {
    pushIfDir(join(bunRoot, "bin"));
  }

  if (platform === "linux") {
    pushIfDir("/home/linuxbrew/.linuxbrew/bin");
  }

  return dirs;
}

export function localProgramDirectories(
  base: NodeJS.ProcessEnv = process.env,
  home = homedir(),
  platform: NodeJS.Platform = process.platform
) {
  const pathValue = base.PATH ?? (platform === "win32" ? base.Path : undefined);
  const dirs = [
    ...(pathValue ?? "").split(delimiter),
    join(home, ".local", "bin"),
    join(home, ".local", "node", "bin"),
    ...nodeManagerDirectories(base, home, platform),
    ...(platform === "win32"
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

export function piAgentDirectory(base: NodeJS.ProcessEnv = process.env) {
  const home =
    validAbsolute(base.HOME) ?? validAbsolute(base.USERPROFILE) ?? homedir();
  const configured = base.PI_CODING_AGENT_DIR?.trim();
  if (configured?.startsWith("~/")) return resolve(home, configured.slice(2));
  return validAbsolute(configured) ?? join(home, ".pi", "agent");
}

// The shared proxy builder strips GEMINI_* for Antigravity's own isolation.
// Add only the model credentials understood by Pi after that filter.
const piProviderKeys: Record<string, readonly string[]> = {
  openai: ["OPENAI_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY"],
  google: ["GEMINI_API_KEY"],
  deepseek: ["DEEPSEEK_API_KEY"],
  openrouter: ["OPENROUTER_API_KEY"],
  mistral: ["MISTRAL_API_KEY"],
  groq: ["GROQ_API_KEY"],
  xai: ["XAI_API_KEY"],
  moonshotai: ["MOONSHOT_API_KEY"],
  "moonshotai-cn": ["MOONSHOT_API_KEY"],
  "kimi-coding": ["KIMI_API_KEY"],
  zai: ["ZAI_API_KEY"],
  "zai-coding-cn": ["ZAI_CODING_CN_API_KEY"],
  minimax: ["MINIMAX_API_KEY"],
  "minimax-cn": ["MINIMAX_CN_API_KEY"],
  "qwen-token-plan": ["QWEN_TOKEN_PLAN_API_KEY"],
  "qwen-token-plan-cn": ["QWEN_TOKEN_PLAN_CN_API_KEY"],
  "qwen-token-plan-individual": ["QWEN_TOKEN_PLAN_API_KEY"],
  "qwen-token-plan-individual-cn": ["QWEN_TOKEN_PLAN_CN_API_KEY"]
};
const piKeys = [...new Set(Object.values(piProviderKeys).flat())];

// Custom providers may reference one of these same keys in models.json or
// auth.json. Keep those references without exposing all other providers' keys.
export function piModelEnvironment(
  env: Record<string, string>,
  provider: string,
  ...configuration: unknown[]
) {
  const allowed = new Set(piProviderKeys[provider] ?? []);
  const visit = (value: unknown) => {
    if (typeof value === "string") {
      for (const match of value.matchAll(
        /(?<!\$)\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/gu
      )) {
        const key = match[1] ?? match[2];
        if (key && piKeys.includes(key)) allowed.add(key);
      }
    } else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object")
      Object.values(value).forEach(visit);
  };
  configuration.forEach(visit);
  const result = { ...env };
  for (const key of piKeys) if (!allowed.has(key)) delete result[key];
  return result;
}

// Pi's undici accepts socks5 and forwards the hostname. The same socks5h
// URL understood by npm prevents Pi from even starting RPC.
export function piProxyUrl(proxyUrl: string | undefined) {
  return proxyUrl?.replace(/^socks5h:/iu, "socks5:");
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
    "NO_PROXY",
    "no_proxy"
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
    provider === "pi" ? piProxyUrl(proxyUrl) : proxyUrl
  );
  if (provider === "codex" && isolatedHome) env.CODEX_HOME = isolatedHome;
  if (provider === "pi") {
    env.PI_CODING_AGENT_DIR = piAgentDirectory(base);
    if (base.PI_OFFLINE) env.PI_OFFLINE = base.PI_OFFLINE;
    for (const key of piKeys) if (base[key]) env[key] = base[key];
  }
  delete env.AGY_CLI_DISABLE_AUTO_UPDATE;
  return env as Record<string, string>;
}
