import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, open, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { removePath, sha256Hex } from "@deepwrite/shared/node";
import type { LocalAgentProvider } from "@deepwrite/contracts";
import {
  localAgentEnv,
  localProgramDirectories,
  piProxyUrl
} from "../extras/local-agent-env";
import {
  isPiNpmEntry,
  nodeCommand,
  piCommand,
  piNpmPrefix
} from "../extras/local-pi-program";

const exec = promisify(execFile);
const programs = {
  codex: {
    binary: "codex",
    package: "@openai/codex",
    version: /^codex-cli (\d+\.\d+\.\d+)$/u
  },
  "claude-code": {
    binary: "claude",
    package: "@anthropic-ai/claude-code",
    version: /^(\d+\.\d+\.\d+) \(Claude Code\)$/u
  },
  pi: {
    binary: "pi",
    package: "@earendil-works/pi-coding-agent",
    version: /^(?:pi\s+)?(\d+\.\d+\.\d+)(?:-[0-9A-Za-z.-]+)?$/u
  }
};

export function localCandidates(
  provider: LocalAgentProvider,
  directories = localProgramDirectories(),
  windows = process.platform === "win32",
  arch = process.arch
) {
  const name = programs[provider].binary;
  return directories.flatMap((dir) => {
    if (!windows) return [join(dir, name)];
    if (provider === "pi") return [join(dir, "pi.exe"), join(dir, "pi.cmd")];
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

// Never run a batch file. Resolve only the fixed package-relative script
// written by npm's cmd-shim, then validate that file like a selected cli.js.
async function piCmdEntry(path: string) {
  const info = await stat(path);
  if (!info.isFile() || info.size > 8192) return;
  const content = await readFile(path, "utf8");
  const entry =
    /"(?:%dp0%\\|%~dp0\\?)(node_modules\\@earendil-works\\pi-coding-agent\\dist\\(?:bundle\\)?cli\.js)"[ \t]+%\*[ \t]*$/imu.exec(
      content
    )?.[1];
  return entry ? join(dirname(path), ...entry.split("\\")) : undefined;
}

async function programStamp(
  provider: LocalAgentProvider,
  executable: string,
  excluded: string[]
) {
  if (!isAbsolute(executable)) return;
  const original = executable;
  if (provider === "pi" && basename(executable).toLowerCase() === "pi.cmd") {
    const entry = await piCmdEntry(executable);
    if (!entry) return;
    executable = entry;
  }
  const name = basename(executable).toLowerCase();
  const base = programs[provider].binary;
  // Linux file dialogs can return the dereferenced npm entry point.
  const officialShimOnly =
    (provider === "codex" &&
      process.platform !== "win32" &&
      name === "codex.js") ||
    (provider === "pi" && name === "cli.js");
  if (!officialShimOnly && name !== base && name !== base + ".exe") return;
  const target = await realpath(executable);
  const isClaudeCodeAppBinary =
    provider === "claude-code" &&
    /[\\/]claude[.]app[\\/]Contents[\\/]MacOS[\\/]claude$/iu.test(target);
  if (
    [target, executable, original].some(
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
    const shebang = header.toString("utf8");
    const officialShim =
      (provider === "codex" &&
        process.platform !== "win32" &&
        isOfficialCodexShimPath(target) &&
        /^#!\/usr\/bin\/env node(?:\r?\n|[ \t]|$)/u.test(shebang)) ||
      (provider === "pi" &&
        isPiNpmEntry(target) &&
        /^#!\/usr\/bin\/env node(?:\r?\n|$)/u.test(shebang));
    if (officialShimOnly ? !officialShim : !native && !officialShim) return;
  } finally {
    await handle.close();
  }
  const fingerprint = sha256Hex(
    JSON.stringify([
      target,
      info.dev,
      info.ino,
      info.size,
      info.ctimeMs,
      info.mtimeMs
    ])
  );
  return { executable, fingerprint, target };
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
  for (const candidate of pinned ? [pinned] : localCandidates(provider)) {
    const stamp = await programStamp(provider, candidate, excluded).catch(
      () => undefined
    );
    if (!stamp || seen.has(stamp.fingerprint)) continue;
    const { executable, fingerprint } = stamp;
    seen.add(fingerprint);
    found = true;
    try {
      const { command, args } =
        provider === "pi"
          ? piCommand(executable, ["--version"])
          : { command: executable, args: ["--version"] };
      const env = localAgentEnv(tmp);
      if (provider === "pi") env.PI_CODING_AGENT_DIR = tmp;
      const { stdout } = await exec(command, args, {
        cwd,
        env,
        timeout: 4000,
        maxBuffer: 8192,
        windowsHide: true,
        killSignal: "SIGKILL"
      });
      const version = programs[provider].version.exec(stdout.trim())?.[1];
      if (provider === "pi" && version) {
        const [major = 0, minor = 0] = version.split(".").map(Number);
        if (major < 1 || (major === 1 && minor < 10)) continue;
      }
      if (version) return { executable, version, fingerprint };
    } catch {
      /* Try the next compatible local installation. */
    }
  }
  return found ? ("incompatible" as const) : ("missing" as const);
}

export async function installLocalNpmPackage(
  args: string[],
  cwd: string,
  tmp: string,
  proxyUrl?: string,
  timeout = 120_000
) {
  let command = "npm";
  const install = ["install", "--no-fund", "--no-audit", ...args];
  if (process.platform === "win32") {
    const root = localProgramDirectories().find((dir) =>
      existsSync(join(dir, "node_modules", "npm", "bin", "npm-cli.js"))
    );
    if (!root) throw new Error("npm not found.");
    command = nodeCommand(root);
    install.unshift(join(root, "node_modules", "npm", "bin", "npm-cli.js"));
  }
  await exec(command, install, {
    cwd,
    env: localAgentEnv(tmp, undefined, proxyUrl),
    timeout,
    maxBuffer: 128 * 1024,
    windowsHide: true,
    killSignal: "SIGKILL"
  });
}

// npm moves the existing global executable out of the way *before* fetching
// packages. Download and check the new CLI elsewhere so a stalled network
// cannot strand the user without Pi. npm owns the final links and rollback.
async function updatePiNpm(
  prefix: string,
  cwd: string,
  tmp: string,
  proxyUrl?: string
) {
  const stage = await mkdtemp(join(tmp, "pi-update-"));
  const args = ["--global", "--ignore-scripts", "--prefix"];
  try {
    await installLocalNpmPackage(
      [...args, stage, programs.pi.package + "@latest"],
      cwd,
      tmp,
      proxyUrl,
      300_000
    );
    const entry =
      process.platform === "win32"
        ? join(stage, "pi.cmd")
        : join(stage, "bin", "pi");
    const candidate = await findLocalProgram("pi", cwd, tmp, [], entry);
    if (typeof candidate === "string")
      throw new Error("The downloaded Pi CLI could not start.");
    await installLocalNpmPackage(
      [
        ...args,
        prefix,
        "--offline",
        programs.pi.package + "@" + candidate.version
      ],
      cwd,
      tmp,
      proxyUrl
    );
  } finally {
    await removePath(stage).catch(() => undefined);
  }
}

export async function updateLocalProgram(
  provider: LocalAgentProvider,
  cwd: string,
  tmp: string,
  proxyUrl?: string,
  executable?: string
) {
  if (provider === "pi") {
    for (const candidate of executable
      ? [executable]
      : localCandidates(provider)) {
      const stamp = await programStamp(provider, candidate, [cwd, tmp]).catch(
        () => undefined
      );
      if (!stamp) continue;
      if (!isPiNpmEntry(stamp.target)) {
        // Standalone Pi manages its own updates. Ignore custom commands in
        // the user's settings and never run an extension update here.
        await exec(stamp.executable, ["--agent-dir", tmp, "update", "--self"], {
          cwd,
          env: localAgentEnv(tmp, undefined, piProxyUrl(proxyUrl)),
          timeout: 120_000,
          maxBuffer: 128 * 1024,
          windowsHide: true,
          killSignal: "SIGKILL"
        });
        return;
      }
      const prefix = piNpmPrefix(stamp.target);
      if (!prefix) throw new Error("Pi is not installed under an npm prefix.");
      return updatePiNpm(prefix, cwd, tmp, proxyUrl);
    }
    throw new Error("No verified Pi installation.");
  }
  await installLocalNpmPackage(
    ["--global", programs[provider].package + "@latest"],
    cwd,
    tmp,
    proxyUrl
  );
}
