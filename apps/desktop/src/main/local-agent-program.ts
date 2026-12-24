import { execFile } from "node:child_process";
import { open, realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { sha256Hex } from "@deepwrite/shared/node";
import type { LocalAgentProvider } from "@deepwrite/contracts";
import {
  localAgentEnv,
  localProgramDirectories
} from "../extras/local-agent-env";

const exec = promisify(execFile);
const binary = (provider: LocalAgentProvider) =>
  provider === "codex" ? "codex" : "claude";
const packageName = (provider: LocalAgentProvider) =>
  provider === "codex" ? "@openai/codex" : "@anthropic-ai/claude-code";

export function localCandidates(
  provider: LocalAgentProvider,
  directories = localProgramDirectories(),
  windows = process.platform === "win32",
  arch = process.arch
) {
  const name = binary(provider);
  return directories.flatMap((dir) => {
    if (!windows) return [join(dir, name)];
    const vendor = arch === "arm64" ? "aarch64" : "x86_64";
    return [
      join(dir, name + ".exe"),
      ...(provider === "codex"
        ? [
            join(
              dir,
              "node_modules",
              "@openai",
              "codex",
              "node_modules",
              "@openai",
              "codex-win32-" + arch,
              "vendor",
              vendor + "-pc-windows-msvc",
              "codex",
              "codex.exe"
            )
          ]
        : [])
    ];
  });
}

function isOfficialCodexShimPath(filePath: string) {
  return filePath.endsWith(
    sep + join("node_modules", "@openai", "codex", "bin", "codex.js")
  );
}

async function programStamp(
  provider: LocalAgentProvider,
  executable: string,
  excluded: string[]
) {
  const name = basename(executable).toLowerCase();
  const base = binary(provider);
  // Linux file dialogs dereference symlinks, returning the official codex.js shim directly.
  const officialShimOnly =
    provider === "codex" && process.platform !== "win32" && name === "codex.js";
  if (
    !isAbsolute(executable) ||
    (!officialShimOnly && name !== base && name !== base + ".exe")
  )
    return;
  const target = await realpath(executable);
  const isClaudeCodeAppBinary =
    provider === "claude-code" &&
    /[\\/]claude[.]app[\\/]Contents[\\/]MacOS[\\/]claude$/iu.test(target);
  if (
    [target, executable].some(
      (path) =>
        (/[.]app[\\/]Contents[\\/]/iu.test(path) && !isClaudeCodeAppBinary) ||
        /[\\/](?:works|[.]deepwrite|[.]agents|materials)[\\/]/iu.test(path) ||
        excluded.some((dir) => path.startsWith(resolve(dir) + sep))
    )
  )
    return;
  const info = await stat(target);
  if (
    !info.isFile() ||
    (process.platform !== "win32" &&
      (!(info.mode & 0o111) || info.mode & 0o002))
  )
    return;
  const handle = await open(target, "r");
  try {
    const data = Buffer.alloc(64);
    const { bytesRead } = await handle.read(data, 0, data.length, 0);
    const header = data.subarray(0, bytesRead);
    const native =
      (bytesRead >= 4 &&
        ["7f454c46", "cffaedfe", "feedfacf", "cafebabe", "cafebabf"].includes(
          header.subarray(0, 4).toString("hex")
        )) ||
      (bytesRead >= 2 && header.toString("ascii", 0, 2) === "MZ");
    const officialShim =
      provider === "codex" &&
      process.platform !== "win32" &&
      isOfficialCodexShimPath(target) &&
      /^#!\/usr\/bin\/env node(?:\r?\n|[ \t]|$)/u.test(header.toString("utf8"));
    if (officialShimOnly ? !officialShim : !native && !officialShim) return;
  } finally {
    await handle.close();
  }
  return sha256Hex(
    JSON.stringify([
      target,
      info.dev,
      info.ino,
      info.size,
      info.ctimeMs,
      info.mtimeMs
    ])
  );
}

export async function findLocalProgram(
  provider: LocalAgentProvider,
  cwd: string,
  tmp: string,
  excluded: string[],
  pinned?: string
) {
  let found = false;
  const seen = new Set<string>();
  for (const executable of pinned ? [pinned] : localCandidates(provider)) {
    const fingerprint = await programStamp(
      provider,
      executable,
      excluded
    ).catch(() => undefined);
    if (!fingerprint || seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    found = true;
    try {
      const { stdout } = await exec(executable, ["--version"], {
        cwd,
        env: localAgentEnv(tmp),
        timeout: 4000,
        maxBuffer: 8192,
        windowsHide: true,
        killSignal: "SIGKILL"
      });
      const version = (
        provider === "codex"
          ? /^codex-cli (\d+\.\d+\.\d+)$/u
          : /^(\d+\.\d+\.\d+) \(Claude Code\)$/u
      ).exec(stdout.trim())?.[1];
      if (version) return { executable, version, fingerprint };
    } catch {
      /* Try the next compatible local installation. */
    }
  }
  return found ? ("incompatible" as const) : ("missing" as const);
}

/** Update the official npm installation used by the local CLI. */
export async function updateLocalProgram(
  provider: LocalAgentProvider,
  cwd: string,
  tmp: string,
  proxyUrl?: string
) {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  await exec(
    npm,
    [
      "install",
      "--global",
      "--no-fund",
      "--no-audit",
      `${packageName(provider)}@latest`
    ],
    {
      cwd,
      env: localAgentEnv(tmp, provider, proxyUrl),
      timeout: 120_000,
      maxBuffer: 32_768,
      windowsHide: true,
      killSignal: "SIGKILL"
    }
  );
}
