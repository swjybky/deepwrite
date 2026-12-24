import { spawnSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { assertElectronLaunchAllowed } from "../../electron-launch-environment.mjs";
import { CLIENT_NAME, callTool, readJsonFile } from "./control.mjs";
import { DEFAULT_IDLE_MINUTES, touchLastUsed } from "./idle.mjs";
import { launchdLabel, removeLaunchdJob, startDetached } from "./launch.mjs";
import { CliError } from "./output.mjs";
import {
  DESKTOP_APP_DIR,
  REPO_ROOT,
  insideEnv,
  installedProfile
} from "./paths.mjs";
import {
  commandLine,
  fetchJson,
  freePort,
  isAlive,
  signal,
  waitUntil
} from "./processes.mjs";

const LAUNCHER = join(REPO_ROOT, "tools/run-desktop-dev.mjs");
const WATCHED_LAUNCHER = join(
  REPO_ROOT,
  "tools/dwtest/lib/watched-launcher.mjs"
);

/** Model settings and the site login; never works, sync or backup identity. */
export const COPIED_CONFIG = [
  "models.json",
  "image-models.json",
  "voice.json",
  "web-search.json",
  "marketplace-session.json",
  "deepwrite-official-models-cache.json",
  "deepwrite-free-models-cache.json"
];
export const DEFAULT_TEST_MODEL_ID = "deepwrite-site-official-deepseek-flash";

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function writeJson(layout, file, value, mode) {
  const path = insideEnv(layout, file);
  await writeFile(`${path}.tmp`, `${JSON.stringify(value, null, 2)}\n`, {
    ...(mode ? { mode } : {})
  });
  await rename(`${path}.tmp`, path);
}

export const readState = (layout) => readJsonFile(layout.stateFile);

const isLauncher = (pid) =>
  commandLine(pid)?.includes("run-desktop-dev.mjs") ?? false;
const isElectron = (pid) => /electron/iu.test(commandLine(pid) ?? "");

/** Follows the installed app's storage-location pointer, as Main does. */
async function installedConfigDirectory() {
  const profile = installedProfile();
  const pointer = await readJsonFile(
    join(dirname(profile), `.${basename(profile)}.storage-location.json`)
  );
  return join(pointer?.currentPath ?? profile, "config");
}

export function generatedConfig(layout, now) {
  return {
    "general-settings.json": {
      version: 2,
      permissionMode: "auto-approve",
      autoSave: true,
      language: "zh-CN",
      showInMenuBar: false,
      externalControlEnabled: true
    },
    "workspace-directory.json": { version: 1, path: layout.workspace },
    "external-control.json": {
      version: 1,
      clients: [{ name: CLIENT_NAME, approvedAt: now }]
    }
  };
}

export async function seed(layout) {
  await mkdir(insideEnv(layout, layout.config), {
    recursive: true,
    mode: 0o700
  });
  await mkdir(insideEnv(layout, layout.workspace), { recursive: true });
  const source = await installedConfigDirectory();
  const copied = [];
  for (const file of COPIED_CONFIG) {
    if (!(await exists(join(source, file)))) continue;
    await copyFile(
      join(source, file),
      insideEnv(layout, join(layout.config, file))
    );
    copied.push(file);
  }
  let defaultModel;
  const modelsFile = join(layout.config, "models.json");
  const models = await readJsonFile(modelsFile);
  if (models?.models?.some((model) => model.id === DEFAULT_TEST_MODEL_ID)) {
    await writeJson(
      layout,
      modelsFile,
      {
        ...models,
        defaultModelId: DEFAULT_TEST_MODEL_ID
      },
      0o600
    );
    defaultModel = DEFAULT_TEST_MODEL_ID;
  } else {
    defaultModel = models?.defaultModelId;
  }
  const files = generatedConfig(layout, new Date().toISOString());
  for (const [file, value] of Object.entries(files)) {
    await writeJson(layout, join(layout.config, file), value);
  }
  return {
    source,
    copied,
    written: Object.keys(files),
    defaultModel: defaultModel ?? null,
    ...(copied.includes("models.json")
      ? {}
      : { warning: "正式版没有模型配置，智能体相关功能在测试实例里不可用" })
  };
}

const isSeeded = (layout) =>
  exists(join(layout.config, "general-settings.json"));

async function appStatus(layout) {
  try {
    return await callTool(layout, "get_app_status", {}, { timeoutMs: 5_000 });
  } catch (error) {
    return { error: error.code ?? error.message };
  }
}

/** The developer's own `pnpm dev`, reported read-only and never touched. */
async function developerInstance() {
  const state = await readJsonFile(
    join(homedir(), ".deepwrite/control-dev/control.json")
  );
  return { running: Boolean(state?.pid && isAlive(state.pid)) };
}

export async function status(layout) {
  const state = await readState(layout);
  const control = await readJsonFile(layout.controlState);
  const launcherAlive = Boolean(state && isLauncher(state.launcherPid));
  const electronAlive = Boolean(
    launcherAlive && control?.pid && isElectron(control.pid)
  );
  const app =
    electronAlive && control.status === "ready"
      ? await appStatus(layout)
      : undefined;
  const cdp =
    electronAlive && state.cdpPort
      ? await fetchJson(`http://127.0.0.1:${state.cdpPort}/json/version`)
      : undefined;
  return {
    env: layout.name,
    envRoot: layout.envRoot,
    seeded: await isSeeded(layout),
    running: launcherAlive,
    ready: Boolean(app?.rendererReady && cdp),
    ...(state ? { instance: state } : {}),
    electron: electronAlive
      ? { pid: control.pid, controlStatus: control.status }
      : { running: false },
    app: app ?? { error: "not_running" },
    cdpReachable: Boolean(cdp)
  };
}

function gitRevision() {
  const head = spawnSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: REPO_ROOT,
    encoding: "utf8"
  }).stdout.trim();
  const dirty = spawnSync("git", ["status", "--porcelain"], {
    cwd: REPO_ROOT,
    encoding: "utf8"
  }).stdout.trim();
  return { head, dirty: dirty.length > 0 };
}

export async function doctor(layout) {
  const current = await status(layout);
  const checks = [
    { check: "seeded", ok: current.seeded },
    { check: "launcher_running", ok: current.running },
    { check: "electron_running", ok: current.electron.running !== false },
    {
      check: "control_ready",
      ok: !current.app.error,
      detail: current.app.error
    },
    { check: "renderer_ready", ok: Boolean(current.app.rendererReady) },
    { check: "cdp_reachable", ok: current.cdpReachable }
  ];
  const healthy = checks.every((item) => item.ok);
  return {
    healthy,
    env: layout.name,
    checks,
    ...(current.instance
      ? {
          startedAt: current.instance.startedAt,
          startedAtRevision: current.instance.revision,
          logFile: current.instance.logFile
        }
      : {}),
    repoRevisionNow: gitRevision(),
    appVersion: current.app.appVersion,
    developerInstance: await developerInstance(),
    ...(healthy
      ? {}
      : {
          nextSteps:
            !current.seeded || !current.running
              ? ["运行 pnpm -s dwtest env start"]
              : [
                  "运行 pnpm -s dwtest logs --errors 看原因",
                  "运行 pnpm -s dwtest env restart"
                ]
        })
  };
}

async function logTail(file, lines = 40) {
  try {
    return (await readFile(file, "utf8")).split("\n").slice(-lines).join("\n");
  } catch {
    return "";
  }
}

export function launcherProgram({
  envName,
  idleMinutes,
  cdpPort,
  inspectPort,
  platform = process.platform
}) {
  return [
    process.execPath,
    WATCHED_LAUNCHER,
    envName,
    String(idleMinutes),
    LAUNCHER,
    "--remoteDebuggingPort",
    String(cdpPort),
    "--inspect",
    String(inspectPort),
    // Linux desktops with AppArmor userns restriction or agent shells with
    // no_new_privs cannot use chrome-sandbox's SUID helper.
    ...(platform === "linux" ? ["--noSandbox"] : [])
  ];
}

export async function start(
  layout,
  { timeoutMs = 180_000, idleMinutes = DEFAULT_IDLE_MINUTES } = {}
) {
  if (!(idleMinutes > 0)) {
    throw new CliError("cli.invalid_args", "--idle 必须是大于 0 的分钟数。");
  }
  if (process.platform === "win32") {
    throw new CliError(
      "env.unsupported_platform",
      "测试实例只支持 macOS 和 Linux。"
    );
  }
  try {
    assertElectronLaunchAllowed();
  } catch (error) {
    throw new CliError("env.sandbox_blocked", error.message, {
      nextSteps: ["在沙盒外运行这条命令；不要在沙盒内重试，把桌面验证记为受阻"]
    });
  }
  const current = await status(layout);
  if (current.running) {
    if (current.ready) return { ...current, reused: true };
    throw new CliError("env.running_unhealthy", "测试实例在运行但没就绪。", {
      nextSteps: [
        "运行 pnpm -s dwtest env doctor",
        "运行 pnpm -s dwtest env restart"
      ]
    });
  }
  const seeded = (await isSeeded(layout)) ? undefined : await seed(layout);

  const ensure = spawnSync(
    process.execPath,
    [join(REPO_ROOT, "tools/ensure-electron-runtime.mjs")],
    { cwd: DESKTOP_APP_DIR, encoding: "utf8" }
  );
  if (ensure.status !== 0) {
    throw new CliError("env.electron_missing", "Electron 运行时不可用。", {
      nextSteps: ["运行 pnpm install 后重试"],
      details: { output: `${ensure.stdout}${ensure.stderr}`.slice(-2_000) }
    });
  }
  for (const directory of [layout.logs, layout.control, layout.workspace]) {
    await mkdir(insideEnv(layout, directory), { recursive: true });
  }
  await rm(insideEnv(layout, layout.controlState), { force: true });
  await touchLastUsed(layout);

  const cdpPort = await freePort();
  // Main's inspector: only Main can capture a window macOS stopped painting.
  const inspectPort = await freePort();
  const startedAt = new Date().toISOString();
  const logFile = insideEnv(
    layout,
    join(layout.logs, `app-${startedAt.replace(/[:.]/gu, "-")}.log`)
  );
  const env = {
    ...process.env,
    DEEPWRITE_DEV_USER_DATA: layout.profile,
    DEEPWRITE_CONTROL_DIR: layout.control,
    DEEPWRITE_TEST_ENV: "1"
  };
  // Agent shells often export it; Electron would then run as plain Node.
  delete env.ELECTRON_RUN_AS_NODE;
  const launcherPid = await startDetached(layout, {
    program: launcherProgram({
      envName: layout.name,
      idleMinutes,
      cdpPort,
      inspectPort
    }),
    cwd: DESKTOP_APP_DIR,
    env,
    logFile
  });
  const state = {
    launcherPid,
    startedAt,
    revision: gitRevision(),
    cdpPort,
    inspectPort,
    idleMinutes,
    logFile,
    marks: {}
  };
  await writeJson(layout, layout.stateFile, state);

  const ready = await waitUntil(
    async () => {
      if (!isAlive(launcherPid)) return { exited: true };
      const now = await status(layout);
      return now.ready ? now : undefined;
    },
    { timeoutMs, intervalMs: 1_000 }
  );
  if (!ready || ready.exited) {
    throw new CliError(
      ready?.exited ? "env.start_exited" : "env.start_timeout",
      ready?.exited
        ? "测试实例启动后退出了。"
        : `测试实例 ${Math.round(timeoutMs / 1000)} 秒内没就绪。`,
      {
        nextSteps: [
          "看 details.logTail 的报错",
          "运行 pnpm -s dwtest env stop 清理后重试"
        ],
        details: { logFile, logTail: await logTail(logFile) }
      }
    );
  }
  const log = await readFile(logFile, "utf8");
  await writeJson(layout, layout.stateFile, {
    ...state,
    readyAt: new Date().toISOString(),
    rendererUrl: log.match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+\/?/u)?.[0]
  });
  return {
    ...(await status(layout)),
    reused: false,
    ...(seeded ? { seeded } : {})
  };
}

export async function stop(layout, { timeoutMs = 30_000 } = {}) {
  const state = await readState(layout);
  const control = await readJsonFile(layout.controlState);
  const launcherPid =
    state && isLauncher(state.launcherPid) ? state.launcherPid : undefined;
  if (!launcherPid) {
    // A finished job stays loaded until booted out.
    if (process.platform === "darwin") removeLaunchdJob(launchdLabel(layout));
    if (state) await rm(insideEnv(layout, layout.stateFile), { force: true });
    return { stopped: false, reason: "not_running" };
  }
  const electronPid =
    control?.pid && isElectron(control.pid) ? control.pid : undefined;
  // The launcher forwards SIGINT to electron-vite's process group, like Ctrl+C,
  // so Electron saves before it exits.
  signal(launcherPid, "SIGINT");
  const gone = () =>
    !isAlive(launcherPid) && !(electronPid && isAlive(electronPid));
  let forced = false;
  if (!(await waitUntil(gone, { timeoutMs }))) {
    forced = true;
    if (electronPid) signal(electronPid, "SIGTERM");
    signal(launcherPid, "SIGTERM");
    if (!(await waitUntil(gone, { timeoutMs: 10_000 }))) {
      if (electronPid) signal(electronPid, "SIGKILL");
      signal(launcherPid, "SIGKILL");
    }
  }
  if (process.platform === "darwin") removeLaunchdJob(launchdLabel(layout));
  await rm(insideEnv(layout, layout.stateFile), { force: true });
  return {
    stopped: true,
    forced,
    launcherPid,
    electronPid: electronPid ?? null
  };
}

/** Removes what the app wrote; keeps config unless `all`. Evidence is elsewhere. */
export async function reset(layout, { all = false } = {}) {
  const state = await readState(layout);
  if (state && isLauncher(state.launcherPid)) {
    throw new CliError("env.running", "测试实例在运行，不能重置。", {
      nextSteps: ["先运行 pnpm -s dwtest env stop"]
    });
  }
  if (all) {
    await rm(insideEnv(layout, layout.envRoot), {
      recursive: true,
      force: true
    });
    return { removed: [layout.envRoot] };
  }
  const removed = [];
  for (const [directory, keep] of [
    [layout.profile, new Set(["config"])],
    [layout.workspace, new Set()],
    [layout.control, new Set()]
  ]) {
    let names = [];
    try {
      names = await readdir(directory);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    for (const name of names.filter((entry) => !keep.has(entry))) {
      const target = insideEnv(layout, join(directory, name));
      await rm(target, { recursive: true, force: true, maxRetries: 3 });
      removed.push(target);
    }
  }
  return { removed, kept: [layout.config, layout.logs] };
}
