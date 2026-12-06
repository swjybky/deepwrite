import {
  AntigravityVersionSchema,
  createAntigravityProcessEnvironment,
  type AntigravitySetupState
} from "@deepwrite/contracts";
import { isRecord } from "@deepwrite/shared";
import { readJsonIfExists, sha256Hex } from "@deepwrite/shared/node";
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, lstat, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { promisify } from "node:util";

export type AntigravityHostOptions = {
  env?: NodeJS.ProcessEnv;
  home?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  allowTestOverrides?: boolean;
};

type ExecutableState = AntigravitySetupState["executable"];
export type AntigravityDetection =
  | { state: "missing" }
  | {
      state: "ready" | "too_old";
      source: NonNullable<ExecutableState["source"]>;
      version: string;
      supportsLogin: boolean;
      path: string;
      fingerprint: string;
    };

type ProbeResult = { version: string; hasAcp: boolean; supportsLogin: boolean };
export type AntigravityProbe = (
  path: string,
  timeout?: number
) => Promise<ProbeResult | undefined>;
const exec = promisify(execFile);
const minimumVersion = "1.5.1";
async function readReleaseId(root: string, pattern: RegExp) {
  const raw = await readJsonIfExists(join(root, "active.json")).catch(
    () => undefined
  );
  return isRecord(raw) &&
    typeof raw.releaseId === "string" &&
    pattern.test(raw.releaseId)
    ? raw.releaseId
    : undefined;
}

export function antigravityTestOverrides({
  env = process.env,
  allowTestOverrides
}: AntigravityHostOptions) {
  return allowTestOverrides !== false && env.DEEPWRITE_TEST_ENV === "1";
}

export function antigravityToolRoot(
  userDataPath: string,
  { platform = process.platform, arch = process.arch }: AntigravityHostOptions
) {
  return join(userDataPath, "tools", "antigravity-cli", `${platform}-${arch}`);
}

export function antigravityExecutableName(platform: NodeJS.Platform) {
  return platform === "win32" ? "antigravity.exe" : "antigravity";
}

export function compareAntigravityVersions(a: string, b: string) {
  const av = a.split(".").map(BigInt);
  const bv = b.split(".").map(BigInt);
  for (const [index, part] of av.entries()) {
    const other = bv[index];
    if (other !== undefined && part !== other) return part > other ? 1 : -1;
  }
  return 0;
}

export type AntigravityProbeOptions = {
  platform?: NodeJS.Platform | undefined;
  resolveProxy?: (() => Promise<string | undefined>) | undefined;
  useSystemProxy?: boolean | (() => boolean) | undefined;
};

export function probeAntigravityExecutable(
  env = process.env,
  options: AntigravityProbeOptions = {}
): AntigravityProbe {
  return async (path, timeout = 3_000) => {
    if (!isAbsolute(path)) return undefined;
    try {
      await access(path, constants.X_OK);
      if (!(await stat(path)).isFile()) return undefined;
    } catch {
      return undefined;
    }
    const useSystemProxy =
      typeof options.useSystemProxy === "function"
        ? options.useSystemProxy()
        : (options.useSystemProxy ?? true);
    const proxyUrl = useSystemProxy
      ? await options.resolveProxy?.().catch(() => undefined)
      : undefined;
    const processEnv = createAntigravityProcessEnvironment(
      env,
      tmpdir(),
      (options.platform ?? process.platform) === "win32",
      { proxyUrl, useSystemProxy }
    );
    const output = (args: string[]) =>
      exec(path, args, {
        timeout,
        maxBuffer: 128_000,
        windowsHide: true,
        env: processEnv
      }).then(
        ({ stdout, stderr }) => `${stdout}\n${stderr}`,
        () => ""
      );
    const parsed = AntigravityVersionSchema.safeParse(
      /(?:^|\s)v?(\d+\.\d+\.\d+)(?=$|\s)/u.exec(
        await output(["--version"])
      )?.[1]
    );
    if (!parsed.success) return undefined;
    // Old CLIs without `acp` start a full session on `acp --help`.
    if (compareAntigravityVersions(parsed.data, minimumVersion) < 0)
      return { version: parsed.data, hasAcp: false, supportsLogin: false };
    const help = await output(["acp", "--help"]);
    const hasAcp = /\bacp\b/iu.test(help);
    return {
      version: parsed.data,
      hasAcp,
      supportsLogin: hasAcp && /(?:^|\s)--login(?=\s|[=,]|$)/u.test(help)
    };
  };
}

export async function installedAntigravityPath(
  root: string,
  id: string,
  platform: NodeJS.Platform
) {
  const directory = join(root, "versions", id);
  const marker = await readJsonIfExists(
    join(directory, ".install-complete.json")
  ).catch(() => undefined);
  const name = antigravityExecutableName(platform);
  if (
    !isRecord(marker) ||
    !AntigravityVersionSchema.safeParse(marker.version).success ||
    !isRecord(marker.executable) ||
    marker.executable.name !== name
  )
    return undefined;
  const path = join(directory, name);
  const file = await lstat(path).catch(() => undefined);
  return file?.isFile() &&
    file.size > 0 &&
    file.size === marker.executable.bytes
    ? path
    : undefined;
}

export function activeAntigravityRelease(root: string) {
  return readReleaseId(root, /^[a-f0-9]{64}$/u);
}

async function* candidates(
  userDataPath: string,
  options: AntigravityHostOptions
): AsyncGenerator<{ path: string; source: "managed" | "local" }> {
  const {
    env = process.env,
    home = homedir(),
    platform = process.platform,
    arch = process.arch
  } = options;
  const override = env.DEEPWRITE_ANTIGRAVITY_BIN?.trim();
  if (override && isAbsolute(override))
    yield { path: override, source: "local" };

  const root = antigravityToolRoot(userDataPath, options);
  const active = await activeAntigravityRelease(root);
  const managed =
    active && (await installedAntigravityPath(root, active, platform));
  if (managed) yield { path: managed, source: "managed" };
  if (
    antigravityTestOverrides(options) &&
    env.DEEPWRITE_ANTIGRAVITY_EXTERNAL === "0"
  )
    return;

  const name = antigravityExecutableName(platform);
  const names = [name, platform === "win32" ? "agy.exe" : "agy"];
  for (const directory of (env.PATH ?? "")
    .split(delimiter)
    .filter(isAbsolute)) {
    for (const executable of names)
      yield { path: join(directory, executable), source: "local" };
  }

  const fallback = join(
    home,
    ".t3",
    "tools",
    "antigravity-acp",
    `${platform}-${arch}`
  );
  const id = await readReleaseId(fallback, /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u);
  if (id) {
    for (const executable of platform === "win32" ? names : [name]) {
      yield {
        path: join(fallback, "versions", id, executable),
        source: "local"
      };
    }
  }
}

export async function resolveAntigravityExecutable(
  userDataPath: string,
  options: AntigravityHostOptions = {},
  probe = probeAntigravityExecutable(options.env)
): Promise<AntigravityDetection> {
  const checked = new Set<string>();
  let old: AntigravityDetection | undefined;
  let managed: AntigravityDetection | undefined;
  for await (const { path, source } of candidates(userDataPath, options)) {
    if (checked.has(path)) continue;
    checked.add(path);
    const result = await probe(path);
    if (!result) continue;
    const { version, hasAcp, supportsLogin } = result;
    const belowMinimum =
      compareAntigravityVersions(version, minimumVersion) < 0;
    if (!hasAcp && !belowMinimum) continue;
    const executable = {
      source,
      path,
      version,
      supportsLogin,
      fingerprint: sha256Hex(JSON.stringify([source, path, version]))
    };
    if (!belowMinimum && supportsLogin) {
      const ready = { state: "ready" as const, ...executable };
      if (source === "local") return ready;
      managed = ready;
      continue;
    }
    old ??= { state: "too_old", ...executable };
  }
  return managed ?? old ?? { state: "missing" };
}
