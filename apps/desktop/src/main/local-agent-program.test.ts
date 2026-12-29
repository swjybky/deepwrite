import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  localAgentEnv,
  localProgramDirectories,
  piAgentDirectory,
  piModelEnvironment
} from "../extras/local-agent-env";
import {
  findLocalProgram,
  localCandidates,
  updateLocalProgram
} from "./local-agent-program";

const posixIt = process.platform === "win32" ? it.skip : it;

let root: string;

beforeEach(async () => {
  // macOS links its temp directory, and child processes report the real path.
  root = await realpath(await mkdtemp(join(tmpdir(), "dw-local-program-")));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it("keeps Pi model keys and the selected profile separate from other CLIs", () => {
  const base = {
    HOME: root,
    PI_CODING_AGENT_DIR: join(root, "profiles", "writing"),
    PI_OFFLINE: "1",
    GEMINI_API_KEY: "gemini",
    DEEPSEEK_API_KEY: "deepseek",
    OPENAI_API_KEY: "openai",
    ANTHROPIC_API_KEY: "anthropic",
    ANTHROPIC_BASE_URL: "ignored",
    CODEX_HOME: "ignored",
    PI_SELF_UPDATE_COMMAND: "ignored",
    NODE_OPTIONS: "ignored",
    HTTPS_PROXY: "ignored",
    DEEPWRITE_AG_MCP_TOKEN_FILE: "ignored"
  };
  const pi = localAgentEnv(root, "pi", "http://localhost:3128", base);
  expect(pi).toMatchObject({
    PI_CODING_AGENT_DIR: base.PI_CODING_AGENT_DIR,
    PI_OFFLINE: "1",
    GEMINI_API_KEY: "gemini",
    DEEPSEEK_API_KEY: "deepseek",
    OPENAI_API_KEY: "openai",
    ANTHROPIC_API_KEY: "anthropic",
    HTTPS_PROXY: "http://localhost:3128"
  });
  expect(Object.values(pi)).not.toContain("ignored");
  expect(localAgentEnv(root, "codex", undefined, base)).not.toHaveProperty(
    "PI_CODING_AGENT_DIR"
  );
  expect(
    localAgentEnv(root, "pi", undefined, base).HTTPS_PROXY
  ).toBeUndefined();
  expect(
    piAgentDirectory({ HOME: root, PI_CODING_AGENT_DIR: "relative" })
  ).toBe(join(root, ".pi", "agent"));
  expect(
    piAgentDirectory({ HOME: root, PI_CODING_AGENT_DIR: "~/custom" })
  ).toBe(join(root, "custom"));
});

it("supplies Pi's supported SOCKS5 scheme without rewriting the npm proxy or losing loopback bypasses", () => {
  const proxy = "socks5h://name:pass%3Aword@[::1]:17891";
  const env = localAgentEnv(root, "pi", proxy, { no_proxy: "internal.test" });
  for (const name of [
    "http_proxy",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "https_proxy",
    "HTTP_PROXY",
    "all_proxy"
  ])
    expect(env[name]).toBe("socks5://name:pass%3Aword@[::1]:17891");
  expect(env.no_proxy).toBe("internal.test,localhost,127.0.0.1,::1");
  expect(localAgentEnv(root, undefined, proxy).HTTPS_PROXY).toBe(proxy);
  expect(
    localAgentEnv(root, "pi", undefined, { HTTPS_PROXY: proxy }).HTTPS_PROXY
  ).toBeUndefined();
});

it("passes only the selected Pi provider's keys, including declared custom references", () => {
  const env = localAgentEnv(root, "pi", undefined, {
    HOME: root,
    OPENAI_API_KEY: "openai",
    ANTHROPIC_API_KEY: "anthropic",
    GEMINI_API_KEY: "gemini"
  });
  expect(piModelEnvironment(env, "anthropic")).toMatchObject({
    ANTHROPIC_API_KEY: "anthropic"
  });
  expect(piModelEnvironment(env, "anthropic")).not.toHaveProperty(
    "OPENAI_API_KEY"
  );
  expect(piModelEnvironment(env, "anthropic")).not.toHaveProperty(
    "GEMINI_API_KEY"
  );
  const custom = piModelEnvironment(env, "custom", {
    apiKey: "${GEMINI_API_KEY}",
    headers: { escaped: "$$OPENAI_API_KEY" }
  });
  expect(custom.GEMINI_API_KEY).toBe("gemini");
  expect(custom.OPENAI_API_KEY).toBeUndefined();
  expect(custom.ANTHROPIC_API_KEY).toBeUndefined();
  expect(env.OPENAI_API_KEY).toBe("openai");
});

async function makeDir(...segments: string[]) {
  const dir = join(...segments);
  await mkdir(dir, { recursive: true });
  return dir;
}

describe("localProgramDirectories", () => {
  // nvm's `lts/*` alias is a file named "*", which Windows cannot create.
  posixIt("orders nvm versions by default alias, then semver", async () => {
    const home = await makeDir(root, "home");
    const v18 = await makeDir(
      home,
      ".nvm",
      "versions",
      "node",
      "v18.20.8",
      "bin"
    );
    const v22 = await makeDir(
      home,
      ".nvm",
      "versions",
      "node",
      "v22.22.2",
      "bin"
    );
    const v24 = await makeDir(
      home,
      ".nvm",
      "versions",
      "node",
      "v24.15.0",
      "bin"
    );
    const v24Old = await makeDir(
      home,
      ".nvm",
      "versions",
      "node",
      "v24.2.0",
      "bin"
    );
    const aliasDir = await makeDir(home, ".nvm", "alias", "lts");
    await writeFile(join(home, ".nvm", "alias", "default"), "lts/*\n");
    await writeFile(join(aliasDir, "*"), "lts/jod\n");
    await writeFile(join(aliasDir, "jod"), "v22.22.2\n");

    const dirs = localProgramDirectories(
      { PATH: "/usr/local/bin:/usr/bin:/bin" },
      home,
      "linux"
    );

    const nvmDirs = dirs.filter((d) => d.startsWith(join(home, ".nvm")));
    expect(nvmDirs).toEqual([v22, v24, v24Old, v18]);

    const customNvm = await makeDir(
      root,
      "custom-nvm",
      "versions",
      "node",
      "v23.5.0",
      "bin"
    );
    const customDirs = localProgramDirectories(
      { PATH: "", NVM_DIR: join(root, "custom-nvm") },
      home,
      "linux"
    );
    expect(customDirs).toContain(customNvm);
  });

  it("ignores unsafe nvm alias traversal and falls back to newest installed version", async () => {
    const home = await makeDir(root, "home");
    const v20 = await makeDir(
      home,
      ".nvm",
      "versions",
      "node",
      "v20.19.0",
      "bin"
    );
    const v24 = await makeDir(
      home,
      ".nvm",
      "versions",
      "node",
      "v24.15.0",
      "bin"
    );
    await makeDir(home, ".nvm", "alias");
    await writeFile(
      join(home, ".nvm", "alias", "default"),
      "../../etc/passwd\n"
    );

    const dirs = localProgramDirectories({ PATH: "" }, home, "linux");
    const nvmDirs = dirs.filter((d) => d.startsWith(join(home, ".nvm")));
    expect(nvmDirs).toEqual([v24, v20]);
  });

  it("discovers fnm, volta, mise, asdf, nodenv, n, pnpm, npm and bun directories on POSIX", async () => {
    const home = await makeDir(root, "home");
    const xdgConfig = await makeDir(home, ".config");
    const xdgData = await makeDir(home, ".local", "share");

    const xdgNvm = await makeDir(
      xdgConfig,
      "nvm",
      "versions",
      "node",
      "v24.1.0",
      "bin"
    );
    const fnmDefault = await makeDir(
      xdgData,
      "fnm",
      "aliases",
      "default",
      "bin"
    );
    const fnmVersion = await makeDir(
      xdgData,
      "fnm",
      "node-versions",
      "v22.14.0",
      "installation",
      "bin"
    );
    const volta = await makeDir(home, ".volta", "bin");
    const miseNode = await makeDir(
      xdgData,
      "mise",
      "installs",
      "node",
      "24.10.0",
      "bin"
    );
    const miseShims = await makeDir(xdgData, "mise", "shims");
    const asdfNode = await makeDir(
      home,
      ".asdf",
      "installs",
      "nodejs",
      "22.12.0",
      "bin"
    );
    const nodenv = await makeDir(home, ".nodenv", "versions", "20.18.0", "bin");
    const nBin = await makeDir(home, "n", "bin");
    const pnpmRoot = await makeDir(xdgData, "pnpm");
    const pnpmBin = await makeDir(pnpmRoot, "bin");
    const npmGlobal = await makeDir(home, ".npm-global", "bin");
    const npmrcPrefix = await makeDir(home, "custom-npm");
    const npmrcBin = await makeDir(npmrcPrefix, "bin");
    await writeFile(join(home, ".npmrc"), "prefix=~/custom-npm\n");
    const bunBin = await makeDir(home, ".bun", "bin");

    const dirs = localProgramDirectories(
      { PATH: "/usr/bin:/bin" },
      home,
      "linux"
    );

    for (const expected of [
      xdgNvm,
      fnmDefault,
      fnmVersion,
      volta,
      miseNode,
      miseShims,
      asdfNode,
      nodenv,
      nBin,
      pnpmBin,
      pnpmRoot,
      npmrcBin,
      npmGlobal,
      bunBin
    ]) {
      expect(dirs).toContain(expected);
    }
  });

  it("discovers macOS-specific fnm and pnpm directories", async () => {
    const home = await makeDir(root, "home");
    const macFnm = await makeDir(
      home,
      "Library",
      "Application Support",
      "fnm",
      "aliases",
      "default",
      "bin"
    );
    const macPnpm = await makeDir(home, "Library", "pnpm");

    const dirs = localProgramDirectories({ PATH: "/usr/bin" }, home, "darwin");
    expect(dirs).toContain(macFnm);
    expect(dirs).toContain(macPnpm);
  });

  it("discovers Windows nvm-windows, fnm, volta, mise, pnpm, npm prefix and scoop directories", async () => {
    const home = await makeDir(root, "home");
    const appData = await makeDir(home, "AppData", "Roaming");
    const localAppData = await makeDir(home, "AppData", "Local");

    const nvmSymlink = await makeDir(root, "nvm4w", "nodejs");
    const nvmHome = await makeDir(appData, "nvm");
    const nvmV20 = await makeDir(nvmHome, "v20.19.0");
    const nvmV24 = await makeDir(nvmHome, "v24.15.0");
    const fnmDefault = await makeDir(appData, "fnm", "aliases", "default");
    const fnmV22 = await makeDir(
      appData,
      "fnm",
      "node-versions",
      "v22.14.0",
      "installation"
    );
    const volta = await makeDir(localAppData, "Volta", "bin");
    const miseNode = await makeDir(
      localAppData,
      "mise",
      "installs",
      "node",
      "24.10.0"
    );
    const pnpm = await makeDir(localAppData, "pnpm");
    const npmPrefix = await makeDir(root, "npm-global");
    const scoop = await makeDir(home, "scoop", "shims");

    const dirs = localProgramDirectories(
      {
        PATH: "",
        APPDATA: appData,
        LOCALAPPDATA: localAppData,
        NVM_SYMLINK: nvmSymlink,
        NVM_HOME: nvmHome,
        NPM_CONFIG_PREFIX: npmPrefix
      },
      home,
      "win32"
    );

    expect(dirs.indexOf(nvmSymlink)).toBeGreaterThanOrEqual(0);
    expect(dirs.indexOf(nvmV24)).toBeGreaterThanOrEqual(0);
    expect(dirs.indexOf(nvmV20)).toBeGreaterThan(dirs.indexOf(nvmV24));
    for (const expected of [
      fnmDefault,
      fnmV22,
      volta,
      miseNode,
      pnpm,
      npmPrefix,
      scoop
    ]) {
      expect(dirs).toContain(expected);
    }
    expect(
      localCandidates("codex", [nvmV24], true).some((candidate) =>
        candidate.endsWith(join("codex", "codex.exe"))
      )
    ).toBe(true);
  });

  it("does not append nonexistent version-manager directories", async () => {
    const home = await makeDir(root, "empty-home");
    const dirs = localProgramDirectories({ PATH: "" }, home, "linux");
    expect(dirs).not.toContain(join(home, ".volta", "bin"));
    expect(dirs).not.toContain(join(home, ".bun", "bin"));
    expect(dirs).not.toContain(join(home, ".npm-global", "bin"));
  });
});

describe("findLocalProgram", () => {
  async function writeExecutable(filePath: string, content: string) {
    await writeFile(filePath, content, "utf8");
    await chmod(filePath, 0o755);
  }

  posixIt(
    "auto-discovers nvm Codex under minimal PATH while skipping a ~/.local/bin bash wrapper",
    async () => {
      const home = await makeDir(root, "home");
      const cwd = await makeDir(root, "cwd");
      const tmp = await makeDir(root, "tmp");

      const localBin = await makeDir(home, ".local", "bin");
      await writeExecutable(
        join(localBin, "codex"),
        "#!/usr/bin/env bash\necho 'codex-cli 9.9.9'\n"
      );

      const nvmRoot = join(home, ".nvm", "versions", "node", "v24.15.0");
      const nvmBin = await makeDir(nvmRoot, "bin");
      const shimDir = await makeDir(
        nvmRoot,
        "lib",
        "node_modules",
        "@openai",
        "codex",
        "bin"
      );
      const shimPath = join(shimDir, "codex.js");
      await writeExecutable(
        shimPath,
        '#!/usr/bin/env node\nconsole.log("codex-cli 0.179.0");\n'
      );
      await symlink(process.execPath, join(nvmBin, "node"));
      const codexLink = join(nvmBin, "codex");
      await symlink(
        "../lib/node_modules/@openai/codex/bin/codex.js",
        codexLink
      );
      await makeDir(home, ".nvm", "alias");
      await writeFile(join(home, ".nvm", "alias", "default"), "v24.15.0\n");

      const envKeys = [
        "HOME",
        "PATH",
        "NVM_DIR",
        "FNM_DIR",
        "FNM_MULTISHELL_PATH",
        "VOLTA_HOME",
        "MISE_DATA_DIR",
        "ASDF_DATA_DIR",
        "ASDF_DIR",
        "NODENV_ROOT",
        "N_PREFIX",
        "PNPM_HOME",
        "NPM_CONFIG_PREFIX",
        "npm_config_prefix",
        "BUN_INSTALL",
        "XDG_CONFIG_HOME",
        "XDG_DATA_HOME"
      ] as const;
      const saved = Object.fromEntries(
        envKeys.map((key) => [key, process.env[key]])
      );
      try {
        for (const key of envKeys) delete process.env[key];
        process.env.HOME = home;
        process.env.PATH = join(root, "empty-path");

        const env = localAgentEnv(tmp, "codex");
        expect((env.PATH ?? "").split(delimiter)).toContain(nvmBin);

        const result = await findLocalProgram("codex", cwd, tmp, [cwd, tmp]);
        expect(result).toMatchObject({
          executable: codexLink,
          version: "0.179.0"
        });
      } finally {
        for (const key of envKeys) {
          if (saved[key] === undefined) delete process.env[key];
          else process.env[key] = saved[key];
        }
      }
    }
  );

  posixIt(
    "accepts dereferenced official codex.js shim while rejecting non-official scripts and bash wrappers",
    async () => {
      const cwd = await makeDir(root, "cwd");
      const tmp = await makeDir(root, "tmp");
      const excluded = await makeDir(root, "excluded");
      const nodeBin = await makeDir(root, "node-bin");
      await symlink(process.execPath, join(nodeBin, "node"));

      const officialDir = await makeDir(
        root,
        "lib",
        "node_modules",
        "@openai",
        "codex",
        "bin"
      );
      const officialShim = join(officialDir, "codex.js");
      await writeExecutable(
        officialShim,
        '#!/usr/bin/env node\nconsole.log("codex-cli 0.179.0");\n'
      );

      const randomJs = join(await makeDir(root, "random"), "codex.js");
      await writeExecutable(
        randomJs,
        '#!/usr/bin/env node\nconsole.log("codex-cli 0.179.0");\n'
      );

      const fakeNodeModulesJs = join(
        await makeDir(root, "fake_node_modules", "@openai", "codex", "bin"),
        "codex.js"
      );
      await writeExecutable(
        fakeNodeModulesJs,
        '#!/usr/bin/env node\nconsole.log("codex-cli 0.179.0");\n'
      );

      const bashShim = join(
        await makeDir(
          root,
          "bash-pkg",
          "node_modules",
          "@openai",
          "codex",
          "bin"
        ),
        "codex.js"
      );
      await writeExecutable(
        bashShim,
        "#!/usr/bin/env bash\necho 'codex-cli 0.179.0'\n"
      );

      const spoofShebangShim = join(
        await makeDir(
          root,
          "spoof-pkg",
          "node_modules",
          "@openai",
          "codex",
          "bin"
        ),
        "codex.js"
      );
      await writeExecutable(
        spoofShebangShim,
        '#!/usr/bin/env node-evil\nconsole.log("codex-cli 0.179.0");\n'
      );

      const bashWrapper = join(await makeDir(root, "bin"), "codex");
      await writeExecutable(
        bashWrapper,
        "#!/usr/bin/env bash\necho 'codex-cli 0.179.0'\n"
      );

      const excludedShim = join(
        await makeDir(excluded, "node_modules", "@openai", "codex", "bin"),
        "codex.js"
      );
      await writeExecutable(
        excludedShim,
        '#!/usr/bin/env node\nconsole.log("codex-cli 0.179.0");\n'
      );

      const elfNamedCodexJs = join(await makeDir(root, "elf-js"), "codex.js");
      await writeFile(elfNamedCodexJs, Buffer.from([0x7f, 0x45, 0x4c, 0x46]));
      await chmod(elfNamedCodexJs, 0o755);

      const savedPath = process.env.PATH;
      try {
        process.env.PATH = nodeBin;

        const accepted = await findLocalProgram(
          "codex",
          cwd,
          tmp,
          [excluded],
          officialShim
        );
        expect(accepted).toMatchObject({
          executable: officialShim,
          version: "0.179.0"
        });

        expect(
          await findLocalProgram(
            "claude-code",
            cwd,
            tmp,
            [excluded],
            officialShim
          )
        ).toBe("missing");

        for (const rejected of [
          randomJs,
          fakeNodeModulesJs,
          bashShim,
          spoofShebangShim,
          bashWrapper,
          excludedShim,
          elfNamedCodexJs,
          resolve("relative", "codex.js").slice(1)
        ]) {
          expect(
            await findLocalProgram("codex", cwd, tmp, [excluded], rejected)
          ).toBe("missing");
        }
      } finally {
        process.env.PATH = savedPath;
      }
    }
  );
});

describe("Pi CLI", () => {
  async function piEntry(packageRoot: string, output: string, bundle = true) {
    const dir = await makeDir(
      packageRoot,
      "node_modules",
      "@earendil-works",
      "pi-coding-agent",
      "dist",
      ...(bundle ? ["bundle"] : [])
    );
    const entry = join(dir, "cli.js");
    await writeFile(
      entry,
      "#!/usr/bin/env node\nconsole.log(" + JSON.stringify(output) + ");\n",
      { mode: 0o755 }
    );
    return entry;
  }

  beforeEach(() => {
    vi.stubEnv("PATH", dirname(process.execPath));
  });

  it("resolves a standard Windows npm wrapper without executing its batch commands", async () => {
    const bin = await makeDir(root, "windows");
    const wrapper = join(bin, "pi.cmd");
    const entry = await piEntry(bin, "pi 1.10.1");
    expect(localCandidates("pi", [bin], true)).toEqual([
      join(bin, "pi.exe"),
      wrapper
    ]);
    const target =
      "node_modules\\@earendil-works\\pi-coding-agent\\dist\\bundle\\cli.js";
    await writeFile(
      wrapper,
      '@ECHO off\r\n"%_prog%"  "%dp0%\\' + target + '" %*\r\n'
    );
    expect(await findLocalProgram("pi", root, root, [], wrapper)).toMatchObject(
      {
        executable: entry,
        version: "1.10.1"
      }
    );
    await writeFile(wrapper, '"node" "%dp0%\\..\\' + target + '" %*\r\n');
    expect(await findLocalProgram("pi", root, root, [], wrapper)).toBe(
      "missing"
    );
  });

  it("admits direct npm entries only for Pi and requires a supported RPC version", async () => {
    const entry = await piEntry(root, "1.10.0", false);
    expect(await findLocalProgram("pi", root, root, [], entry)).toMatchObject({
      executable: entry,
      version: "1.10.0"
    });
    expect(await findLocalProgram("pi", root, root, [root], entry)).toBe(
      "missing"
    );
    expect(await findLocalProgram("codex", root, root, [], entry)).toBe(
      "missing"
    );
    for (const version of ["1.9.9", "unknown 1.10.0", "1.10.0\nextra"]) {
      await piEntry(root, version, false);
      expect(await findLocalProgram("pi", root, root, [], entry)).toBe(
        "incompatible"
      );
    }
    await writeFile(entry, "#!/usr/bin/env node-evil\n");
    expect(await findLocalProgram("pi", root, root, [], entry)).toBe("missing");
    const fake = join(root, "cli.js");
    await writeFile(fake, '#!/usr/bin/env node\nconsole.log("1.10.0");\n', {
      mode: 0o755
    });
    expect(await findLocalProgram("pi", root, root, [], fake)).toBe("missing");
  });

  posixIt(
    "follows a packaged npm symlink, rejects arbitrary wrappers and probes native files",
    async () => {
      const entry = await piEntry(join(root, "lib"), "1.10.1-rc.1");
      const bin = await makeDir(root, "bin");
      const pi = join(bin, "pi");
      await symlink(entry, pi);
      await symlink(process.execPath, join(bin, "node"));
      const result = await findLocalProgram("pi", root, root, [], pi);
      expect(result).toMatchObject({ executable: pi, version: "1.10.1" });
      await chmod(entry, 0o777);
      expect(await findLocalProgram("pi", root, root, [], pi)).toBe("missing");
      await rm(pi);
      await writeFile(pi, "#!/bin/sh\necho 1.10.0\n", { mode: 0o755 });
      expect(await findLocalProgram("pi", root, root, [], pi)).toBe("missing");
      await rm(pi);
      // A native executable reaches the version probe, where Node's own banner is rejected.
      // Copied because CI images can ship a world-writable Node, which is refused.
      await copyFile(process.execPath, pi);
      await chmod(pi, 0o755);
      expect(await findLocalProgram("pi", root, root, [], pi)).toBe(
        "incompatible"
      );
    }
  );

  posixIt(
    "updates the selected npm prefix, never handing model keys to npm",
    async () => {
      const prefix = await makeDir(root, "nvm", "v24");
      const entry = await piEntry(join(prefix, "lib"), "1.10.0");
      const cwd = await makeDir(root, "cwd");
      const bin = await makeDir(root, "fixture");
      const home = await makeDir(root, "home");
      await writeFile(
        join(home, ".npmrc"),
        "offline=true\nprefix=" + prefix + "\n"
      );
      vi.stubEnv("HOME", home);
      vi.stubEnv("PATH", bin + delimiter + dirname(process.execPath));
      vi.stubEnv("OPENAI_API_KEY", "not-for-install");
      const next = await piEntry(join(root, "candidate"), "1.12.0");
      await writeFile(
        join(bin, "npm"),
        `#!/usr/bin/env node
        const fs = require("node:fs");
        const path = require("node:path");
        const args = process.argv.slice(2);
        if (!args.includes("--offline")) {
          const stage = args[args.indexOf("--prefix") + 1];
          if (!stage.startsWith(path.join(process.cwd(), "pi-update-")) ||
              !args.includes("@earendil-works/pi-coding-agent@latest")) process.exit(1);
          fs.mkdirSync(path.join(stage, "bin"));
          fs.symlinkSync(${JSON.stringify(next)}, path.join(stage, "bin", "pi"));
        } else {
          fs.writeFileSync("args.json", JSON.stringify({
            args, apiKey: process.env.OPENAI_API_KEY, proxy: process.env.HTTPS_PROXY
          }));
        }
        `,
        { mode: 0o755 }
      );
      await updateLocalProgram("pi", cwd, cwd, "http://localhost:3128", entry);
      expect(
        JSON.parse(await readFile(join(cwd, "args.json"), "utf8"))
      ).toEqual({
        args: expect.arrayContaining([
          "install",
          "--global",
          "--ignore-scripts",
          "--prefix",
          prefix,
          "--offline",
          "@earendil-works/pi-coding-agent@1.12.0"
        ]),
        proxy: "http://localhost:3128"
      });
      await rm(next);
      await rm(join(cwd, "args.json"));
      await expect(
        updateLocalProgram("pi", cwd, cwd, undefined, entry)
      ).rejects.toThrow("could not start");
      await expect(readFile(join(cwd, "args.json"))).rejects.toMatchObject({
        code: "ENOENT"
      });
      await expect(
        updateLocalProgram(
          "pi",
          cwd,
          cwd,
          undefined,
          join(root, "missing", "pi")
        )
      ).rejects.toThrow();
    }
  );
});
