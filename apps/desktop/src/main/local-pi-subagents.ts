import { execFile } from "node:child_process";
import { lstat, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import type { PiSubagentsState } from "@deepwrite/contracts";
import {
  ensureDirectory,
  isNodeError,
  readJsonIfExists,
  removePath,
  renamePath
} from "@deepwrite/shared/node";
import { localAgentEnv } from "../extras/local-agent-env";
import { piCommand } from "../extras/local-pi-program";
import { installLocalNpmPackage } from "./local-agent-program";

const exec = promisify(execFile);
const manifest = z.object({
  name: z.literal("pi-subagents"),
  version: z.string().regex(/^\d+\.\d+\.\d+$/u),
  pi: z.object({ extensions: z.tuple([z.literal("./bundle/index.js")]) })
});

async function pluginVersion(path: string) {
  if (
    !(await lstat(path)).isDirectory() ||
    !(await lstat(join(path, "package.json"))).isFile()
  )
    return;
  const pkg = manifest.safeParse(
    await readJsonIfExists(join(path, "package.json"))
  ).data;
  if (!pkg) return;
  // Earlier releases can fail a Pi 1.10+ foreground child before its
  // selected MCP servers finish connecting (pi-subagents #3510).
  const [major, minor = 0] = pkg.version.split(".").map(Number);
  if (major === 0 && minor < 91) return;
  if (
    !(await lstat(join(path, "bundle"))).isDirectory() ||
    !(await lstat(join(path, "bundle", "index.js"))).isFile()
  )
    return;
  return pkg.version;
}

export async function inspectPiSubagents(
  agentDir: string
): Promise<{ status: PiSubagentsState; path?: string }> {
  const npm = join(agentDir, "npm");
  const modules = join(npm, "node_modules");
  const path = join(modules, "pi-subagents");
  try {
    for (const dir of [npm, modules, path])
      if (!(await lstat(dir)).isDirectory())
        return { status: { state: "incompatible" } };
    const version = await pluginVersion(path).catch(() => undefined);
    if (version) return { status: { state: "ready", version }, path };
  } catch (error) {
    if (isNodeError(error, "ENOENT")) return { status: { state: "missing" } };
  }
  return { status: { state: "incompatible" } };
}

const commands = z.object({
  type: z.literal("response"),
  command: z.literal("get_commands"),
  success: z.literal(true),
  data: z.object({ commands: z.array(z.object({ name: z.string() })) })
});

// Load only the staged extension with an empty Pi profile. A successful npm
// exit does not mean the installed extension can register on this Pi version.
async function verifyExtension(
  executable: string,
  stage: string,
  path: string
) {
  const { command, args } = piCommand(executable, [
    "--agent-dir",
    join(stage, "agent"),
    "--mode",
    "rpc",
    "--offline",
    "--no-session",
    "--no-extensions",
    "--no-skills",
    "--no-mcp",
    "--no-context-files",
    "--no-prompt-templates",
    "-e",
    path
  ]);
  const check = exec(command, args, {
    cwd: stage,
    env: localAgentEnv(stage),
    timeout: 15_000,
    maxBuffer: 512 * 1024,
    windowsHide: true,
    killSignal: "SIGKILL"
  });
  check.child.stdin
    ?.on("error", () => {})
    .end('{"type":"get_commands","id":"check"}\n');
  const { stdout } = await check;
  for (const line of stdout.split("\n")) {
    if (!line) continue;
    const result = commands.safeParse(JSON.parse(line)).data;
    if (result?.data.commands.some(({ name }) => name === "subagents")) return;
  }
  throw new Error("Pi could not load pi-subagents.");
}

export async function installPiSubagents(options: {
  executable: string;
  cwd: string;
  tmp: string;
  proxyUrl?: string | undefined;
  agentDir: string;
  update: boolean;
}) {
  const { agentDir, executable, cwd, tmp, proxyUrl, update } = options;
  const current = await inspectPiSubagents(agentDir);
  if (!update && current.status.state === "ready") return;
  const npm = join(agentDir, "npm");
  const modules = join(npm, "node_modules");
  const target = join(modules, "pi-subagents");
  for (const dir of [npm, modules]) {
    await ensureDirectory(dir);
    if (!(await lstat(dir)).isDirectory())
      throw new Error("Invalid Pi package directory.");
  }
  if (current.status.state === "incompatible") {
    if (
      !(await lstat(target)).isDirectory() ||
      !(await lstat(join(target, "package.json"))).isFile() ||
      !z
        .object({ name: z.literal("pi-subagents") })
        .safeParse(await readJsonIfExists(join(target, "package.json"))).success
    )
      throw new Error("Unrecognized Pi package.");
  }

  // npm may prune unrelated extensions in Pi's shared node_modules. Keep all
  // dependencies nested in the staged package and replace only this folder.
  const stage = await mkdtemp(join(npm, ".deepwrite-"));
  const staged = join(stage, "node_modules", "pi-subagents");
  const backup = join(stage, "previous");
  let restore = false;
  try {
    await installLocalNpmPackage(
      [
        "--prefix",
        stage,
        "--no-package-lock",
        "--no-save",
        "--ignore-scripts",
        "--install-strategy=nested",
        "--legacy-peer-deps",
        "--fetch-retries=1",
        "--fetch-timeout=15000",
        "pi-subagents@latest"
      ],
      cwd,
      tmp,
      proxyUrl
    );
    const version = await pluginVersion(staged);
    if (!version) throw new Error("Invalid pi-subagents package.");
    if (
      current.status.state === "ready" &&
      current.status.version === version &&
      current.path
    ) {
      try {
        await verifyExtension(executable, stage, current.path);
        return;
      } catch {
        // A matching version can still have missing or stale dependencies.
      }
    }
    await verifyExtension(executable, stage, staged);
    if (current.status.state !== "missing") {
      await renamePath(target, backup);
      restore = true;
    }
    await renamePath(staged, target);
    restore = false;
  } finally {
    if (restore) await renamePath(backup, target);
    await removePath(stage).catch(() => undefined);
  }
}
