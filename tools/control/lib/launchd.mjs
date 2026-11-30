import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CliError } from "./output.mjs";
import { assertInsideTestEnvironment } from "./paths.mjs";
import { waitUntil } from "./processes.mjs";

// Agent hosts such as T3 Code record every process ever seen below an agent
// CLI and SIGKILL those still alive when the CLI exits, even after setsid and
// reparenting. A launchd job never sits below the agent, so it survives that.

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
  const id = createHash("sha256").update(layout.root).digest("hex");
  return `com.deepwrite.test-env.${layout.name}.${id.slice(0, 10)}`;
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

function launchctl(args) {
  return spawnSync("launchctl", args, { encoding: "utf8" });
}

function launchdPid(label) {
  const result = launchctl(["print", target(label)]);
  if (result.status !== 0) return undefined;
  return Number(result.stdout.match(/^\s*pid = (\d+)$/mu)?.[1]) || undefined;
}

export function removeLaunchdJob(label) {
  launchctl(["bootout", target(label)]);
}

/** Runs `program` as a one-shot job in the user's GUI session; returns its pid. */
export async function startLaunchdJob(layout, { program, cwd, env, logFile }) {
  const label = launchdLabel(layout);
  // A finished job stays loaded until booted out; clear it so the label is free.
  removeLaunchdJob(label);
  const plistFile = assertInsideTestEnvironment(
    layout,
    join(layout.root, "launchd.plist")
  );
  // The plist carries the environment, so keep it private and remove it once
  // launchd has its own copy.
  await writeFile(
    plistFile,
    launchdPlist({ label, program, cwd, env, logFile }),
    { mode: 0o600 }
  );
  let bootstrap;
  try {
    // A just-booted-out label can take a moment to free up.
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
    throw new CliError(
      "env.launchd_failed",
      "无法通过 launchd 启动测试实例。",
      {
        nextSteps: [
          "确认当前用户已登录图形界面（不是纯 SSH 会话）",
          `运行 launchctl print ${target(label)} 查看任务状态`
        ],
        details: { output: `${bootstrap.stdout}${bootstrap.stderr}`.trim() }
      }
    );
  }
  // undefined when the job already exited; the caller reports it with the log tail.
  return waitUntil(() => launchdPid(label), {
    timeoutMs: 10_000,
    intervalMs: 100
  });
}
