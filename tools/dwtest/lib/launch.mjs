import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, openSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CliError } from "./output.mjs";
import { insideEnv } from "./paths.mjs";
import { waitUntil } from "./processes.mjs";

// Agent hosts may SIGKILL every process ever started below the agent when a
// turn ends. A launchd job is never below the agent, so the instance survives.

const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/u;

const escapeXml = (value) =>
  String(value).replace(
    /[&<>"']/gu,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;"
      })[character]
  );

const string = (value) => `<string>${escapeXml(value)}</string>`;

export function launchdLabel(layout) {
  const id = createHash("sha256").update(layout.envRoot).digest("hex");
  return `com.deepwrite.dwtest.${layout.name}.${id.slice(0, 10)}`;
}

export function launchdPlist({ label, program, cwd, env, logFile }) {
  const environment = Object.entries(env)
    .filter(([name, value]) => !INVALID_XML.test(name + value))
    .map(([name, value]) => `<key>${escapeXml(name)}</key>${string(value)}`);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0"><dict>',
    `<key>Label</key>${string(label)}`,
    `<key>ProgramArguments</key><array>${program.map(string).join("")}</array>`,
    `<key>WorkingDirectory</key>${string(cwd)}`,
    `<key>EnvironmentVariables</key><dict>${environment.join("")}</dict>`,
    `<key>StandardOutPath</key>${string(logFile)}`,
    `<key>StandardErrorPath</key>${string(logFile)}`,
    "<key>RunAtLoad</key><true/>",
    "<key>AbandonProcessGroup</key><true/>",
    `<key>ProcessType</key>${string("Interactive")}`,
    "</dict></plist>",
    ""
  ].join("\n");
}

const target = (label) => `gui/${process.getuid()}/${label}`;
const launchctl = (args) => spawnSync("launchctl", args, { encoding: "utf8" });

export function removeLaunchdJob(label) {
  launchctl(["bootout", target(label)]);
}

function launchdPid(label) {
  const result = launchctl(["print", target(label)]);
  if (result.status !== 0) return undefined;
  return Number(result.stdout.match(/^\s*pid = (\d+)$/mu)?.[1]) || undefined;
}

async function startLaunchdJob(layout, { program, cwd, env, logFile }) {
  const label = launchdLabel(layout);
  removeLaunchdJob(label);
  const plistFile = insideEnv(layout, join(layout.envRoot, "launchd.plist"));
  // The plist carries the environment; keep it private and short-lived.
  await writeFile(
    plistFile,
    launchdPlist({ label, program, cwd, env, logFile }),
    { mode: 0o600 }
  );
  let bootstrap;
  try {
    await waitUntil(
      () => {
        bootstrap = launchctl([
          "bootstrap",
          `gui/${process.getuid()}`,
          plistFile
        ]);
        return bootstrap.status === 0;
      },
      { timeoutMs: 5_000, intervalMs: 250 }
    );
  } finally {
    await rm(plistFile, { force: true });
  }
  if (bootstrap.status !== 0) {
    throw new CliError("env.launchd_failed", "launchd 没能启动测试实例。", {
      nextSteps: ["确认当前用户登录了图形界面（不是纯 SSH）"],
      details: { output: `${bootstrap.stdout}${bootstrap.stderr}`.trim() }
    });
  }
  return waitUntil(() => launchdPid(label), {
    timeoutMs: 10_000,
    intervalMs: 100
  });
}

/** Starts `program` outside the caller's process tree; returns its pid. */
export async function startDetached(layout, options) {
  if (process.platform === "darwin") return startLaunchdJob(layout, options);
  const output = openSync(options.logFile, "a");
  const [command, ...args] = options.program;
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: options.env,
    detached: true,
    stdio: ["ignore", output, output]
  });
  closeSync(output);
  child.unref();
  return child.pid;
}
