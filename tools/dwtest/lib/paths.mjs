import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { CliError } from "./output.mjs";

export const REPO_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../.."
);
export const DESKTOP_APP_DIR = join(REPO_ROOT, "apps/desktop");
const ENV_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/u;

export function contains(root, candidate) {
  const offset = relative(root, candidate);
  return (
    offset === "" ||
    (offset !== ".." && !offset.startsWith(`..${sep}`) && !isAbsolute(offset))
  );
}

function appDataDirectory({ home, platform, env }) {
  if (platform === "darwin") return join(home, "Library/Application Support");
  if (platform === "win32") return env.APPDATA ?? join(home, "AppData/Roaming");
  return env.XDG_CONFIG_HOME ?? join(home, ".config");
}

/** The installed app's profile, the only place model settings are copied from. */
export function installedProfile({
  home = homedir(),
  platform = process.platform,
  env = process.env
} = {}) {
  return join(appDataDirectory({ home, platform, env }), "@deepwrite/desktop");
}

/** The developer's real data; the CLI never writes inside these. */
export function protectedRoots({
  home = homedir(),
  platform = process.platform,
  env = process.env
} = {}) {
  const appData = appDataDirectory({ home, platform, env });
  return [
    join(appData, "@deepwrite"),
    join(appData, "DeepWrite"),
    join(home, "Documents"),
    join(home, ".deepwrite")
  ].map((path) => resolve(path));
}

export function resolveRoot({ env = process.env, home = homedir() } = {}) {
  const root = resolve(env.DWTEST_ROOT || join(home, ".deepwrite-verify"));
  const unsafe =
    contains(root, resolve(home)) ||
    protectedRoots({ home, env }).some(
      (path) => contains(path, root) || contains(root, path)
    );
  if (unsafe) {
    throw new CliError(
      "guard.unsafe_root",
      `测试根目录 ${root} 与真实数据重叠，拒绝使用。`,
      {
        nextSteps: [
          "取消 DWTEST_ROOT，使用默认的 ~/.deepwrite-verify",
          "或把 DWTEST_ROOT 指向一个专用的空目录"
        ]
      }
    );
  }
  return root;
}

export function layoutFor(name = "default", options = {}) {
  if (!ENV_NAME.test(name)) {
    throw new CliError(
      "cli.invalid_env",
      `环境名「${name}」无效：只能用小写字母、数字和连字符，最长 32 个字符。`,
      { nextSteps: ["去掉 --env 使用默认环境，或换一个合法的名字"] }
    );
  }
  const root = resolveRoot(options);
  const envRoot = join(root, "envs", name);
  const profile = join(envRoot, "profile");
  return {
    name,
    root,
    envRoot,
    profile,
    config: join(profile, "config"),
    workspace: join(envRoot, "workspace"),
    control: join(envRoot, "control"),
    controlState: join(envRoot, "control", "control.json"),
    logs: join(envRoot, "logs"),
    stateFile: join(envRoot, "state.json"),
    lastUsedFile: join(envRoot, "last-used"),
    evidence: join(root, "evidence")
  };
}

/** Every write and delete inside an environment goes through here. */
export function insideEnv(layout, target) {
  const path = resolve(target);
  if (!contains(layout.envRoot, path)) {
    throw new CliError(
      "guard.outside_env",
      `拒绝改动测试环境之外的路径：${path}`,
      { nextSteps: ["这是 CLI 的防护拦截，检查参数是否指向了真实数据"] }
    );
  }
  return path;
}

/** Evidence lives outside the environments, so stop and reset keep it. */
export function evidencePath(layout, target) {
  const path = resolve(layout.evidence, target);
  if (!contains(layout.evidence, path)) {
    throw new CliError(
      "guard.outside_evidence",
      `证据只能写到 ${layout.evidence} 下：${path}`,
      { nextSteps: ["用相对路径，例如 --out new-book/dialog.png"] }
    );
  }
  return path;
}
