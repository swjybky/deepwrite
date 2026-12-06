import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { writeJsonAtomic } from "@deepwrite/shared/node";
import {
  antigravityToolRoot,
  probeAntigravityExecutable,
  resolveAntigravityExecutable,
  type AntigravityHostOptions
} from "./antigravity-executable";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dw-ag-discovery-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const supported = { version: "1.5.17", hasAcp: true, supportsLogin: true };
async function sources() {
  const pathDir = join(root, "path-bin");
  const options: AntigravityHostOptions = {
    home: join(root, "home"),
    platform: "darwin",
    arch: "arm64",
    env: { PATH: pathDir }
  };
  const profile = join(root, "profile");
  const managedRoot = antigravityToolRoot(profile, options);
  const id = "a".repeat(64);
  const release = join(managedRoot, "versions", id);
  const managed = join(release, "antigravity");
  const fallback = join(
    root,
    "home",
    ".t3",
    "tools",
    "antigravity-acp",
    "darwin-arm64"
  );
  const paths = {
    override: join(root, "custom-bin"),
    managed,
    path: join(pathDir, "antigravity"),
    fallback: join(fallback, "versions", "placeholder-release", "antigravity")
  };
  await writeJsonAtomic(join(managedRoot, "active.json"), { releaseId: id });
  await writeJsonAtomic(join(release, ".install-complete.json"), {
    version: supported.version,
    executable: { name: "antigravity", bytes: 1 }
  });
  await writeFile(managed, "x");
  await writeJsonAtomic(join(fallback, "active.json"), {
    releaseId: "placeholder-release"
  });
  return { options, paths, profile, managedRoot };
}

it("prefers available local installations and falls back to the managed binary", async () => {
  const { options, paths, profile, managedRoot } = await sources();
  const known = new Set(Object.values(paths));
  const probe = vi.fn(async (path: string) =>
    known.has(path) ? supported : undefined
  );
  const discover = (override?: string) =>
    resolveAntigravityExecutable(
      profile,
      {
        ...options,
        env: { ...options.env, DEEPWRITE_ANTIGRAVITY_BIN: override }
      },
      probe
    );
  await expect(discover(paths.override)).resolves.toMatchObject({
    state: "ready",
    source: "local",
    path: paths.override
  });
  expect(probe).toHaveBeenCalledExactlyOnceWith(paths.override);
  await expect(discover()).resolves.toMatchObject({
    state: "ready",
    source: "local",
    path: paths.path
  });
  known.delete(paths.path);
  await expect(discover()).resolves.toMatchObject({
    state: "ready",
    source: "local",
    path: paths.fallback
  });
  known.delete(paths.fallback);
  await expect(discover()).resolves.toMatchObject({
    state: "ready",
    source: "managed",
    path: paths.managed
  });
  await rm(join(managedRoot, "active.json"));
  await expect(discover()).resolves.toEqual({ state: "missing" });
});

it("falls through old installations and returns too_old if no supported candidate remains", async () => {
  const { options, paths, profile, managedRoot } = await sources();
  await rm(join(managedRoot, "active.json"));
  const probe = vi.fn(async (path: string) =>
    path === paths.path
      ? { version: "1.2.16", hasAcp: false, supportsLogin: false }
      : path === paths.fallback
        ? { ...supported }
        : undefined
  );
  await expect(
    resolveAntigravityExecutable(profile, options, probe)
  ).resolves.toMatchObject({ state: "ready", path: paths.fallback });
  probe.mockImplementation(async (path) =>
    path === paths.path ? { ...supported, version: "1.5.0" } : undefined
  );
  await expect(
    resolveAntigravityExecutable(profile, options, probe)
  ).resolves.toMatchObject({ state: "too_old", version: "1.5.0" });
  probe.mockImplementation(async (path) =>
    path === paths.path ? { ...supported, supportsLogin: false } : undefined
  );
  await expect(
    resolveAntigravityExecutable(profile, options, probe)
  ).resolves.toMatchObject({ state: "too_old", supportsLogin: false });
  probe.mockImplementation(async (path) =>
    path === paths.path ? { ...supported, version: "1.5.1" } : undefined
  );
  await expect(
    resolveAntigravityExecutable(profile, options, probe)
  ).resolves.toMatchObject({ state: "ready", version: "1.5.1" });
});

it("skips only the two external fallbacks when explicitly requested in a test profile", async () => {
  const { options, paths, profile, managedRoot } = await sources();
  const probe = vi.fn(async (path: string) =>
    path === paths.path || path === paths.managed ? supported : undefined
  );
  const env = { ...options.env, DEEPWRITE_ANTIGRAVITY_EXTERNAL: "0" };
  const isolated = { ...options, env: { ...env, DEEPWRITE_TEST_ENV: "1" } };
  await expect(
    resolveAntigravityExecutable(profile, isolated, probe)
  ).resolves.toMatchObject({ state: "ready", source: "managed" });
  await rm(join(managedRoot, "active.json"));
  probe.mockClear();
  await expect(
    resolveAntigravityExecutable(profile, isolated, probe)
  ).resolves.toEqual({ state: "missing" });
  expect(probe).not.toHaveBeenCalled();
  await expect(
    resolveAntigravityExecutable(profile, { ...options, env }, probe)
  ).resolves.toMatchObject({ state: "ready", path: paths.path });
  await expect(
    resolveAntigravityExecutable(
      profile,
      { ...isolated, allowTestOverrides: false },
      probe
    )
  ).resolves.toMatchObject({ state: "ready", path: paths.path });
});

it.skipIf(process.platform === "win32")(
  "probes help and version without allowing automatic updates or file-based credentials",
  async () => {
    const path = join(root, "probe");
    await mkdir(join(root, "home"));
    await writeFile(
      path,
      `#!/bin/sh
[ "$AGY_CLI_DISABLE_AUTO_UPDATE" = true ] || exit 1
[ -z "$AGY_ACP_FORCE_FILE_STORAGE" ] || exit 1
if [ "$1" = --version ]; then echo 'Antigravity CLI 1.5.21'; exit; fi
if [ "$1" = acp ] && [ "$2" = --help ]; then echo 'Usage: antigravity acp --login'; exit; fi
exit 1
`,
      { mode: 0o700 }
    );
    await expect(
      probeAntigravityExecutable({
        HOME: join(root, "home"),
        AGY_ACP_FORCE_FILE_STORAGE: "1"
      })(path, 15_000)
    ).resolves.toEqual({ ...supported, version: "1.5.21" });
  },
  // Spawning the script can exceed the 3s default probe timeout on a loaded full run.
  20_000
);

it.skipIf(process.platform === "win32")(
  "injects resolved system proxy during probing when enabled and strips inherited proxy when disabled",
  async () => {
    const path = join(root, "probe-proxy");
    await mkdir(join(root, "home-proxy"));
    await writeFile(
      path,
      `#!/bin/sh
if [ "$1" = --version ]; then
  if [ "$EXPECT_PROXY" = "on" ]; then
    [ "$HTTPS_PROXY" = "http://127.0.0.1:7890" ] && [ "$http_proxy" = "http://127.0.0.1:7890" ] || exit 1
  else
    [ -z "$HTTPS_PROXY" ] && [ -z "$https_proxy" ] && [ -z "$HTTP_PROXY" ] && [ -z "$ALL_PROXY" ] || exit 1
  fi
  echo 'Antigravity CLI 1.5.21'
  exit 0
fi
if [ "$1" = acp ] && [ "$2" = --help ]; then echo 'Usage: antigravity acp --login'; exit 0; fi
exit 1
`,
      { mode: 0o700 }
    );
    const resolveProxy = vi.fn(async () => "http://127.0.0.1:7890");
    await expect(
      probeAntigravityExecutable(
        { HOME: join(root, "home-proxy"), EXPECT_PROXY: "on" },
        { resolveProxy, useSystemProxy: true }
      )(path, 15_000)
    ).resolves.toEqual({ ...supported, version: "1.5.21" });
    expect(resolveProxy).toHaveBeenCalledOnce();

    resolveProxy.mockClear();
    await expect(
      probeAntigravityExecutable(
        {
          HOME: join(root, "home-proxy"),
          EXPECT_PROXY: "off",
          HTTP_PROXY: "http://inherited:7890",
          https_proxy: "http://inherited:7890",
          ALL_PROXY: "socks5h://inherited:7891"
        },
        { resolveProxy, useSystemProxy: false }
      )(path, 15_000)
    ).resolves.toEqual({ ...supported, version: "1.5.21" });
    expect(resolveProxy).not.toHaveBeenCalled();
  },
  20_000
);
