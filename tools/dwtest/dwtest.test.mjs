import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { generatedConfig, launcherProgram } from "./lib/instance.mjs";
import { idleFor, shouldStopIdle, touchLastUsed } from "./lib/idle.mjs";
import { launchdPlist } from "./lib/launch.mjs";
import { markLog, readLog } from "./lib/logs.mjs";
import {
  evidencePath,
  insideEnv,
  layoutFor,
  resolveRoot
} from "./lib/paths.mjs";
import { resolveBackupDialogPaths } from "./lib/ui.mjs";

const CLI = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const home = resolve(tmpdir(), "dwtest-example-home");
const appData = join(
  home,
  process.platform === "darwin"
    ? "Library/Application Support"
    : process.platform === "win32"
      ? "AppData/Roaming"
      : ".config"
);
let scratch;

afterEach(async () => {
  if (scratch) await rm(scratch, { recursive: true, force: true });
  scratch = undefined;
});

describe("test root guard", () => {
  it("defaults to ~/.deepwrite-verify", () => {
    expect(resolveRoot({ env: {}, home })).toBe(
      join(home, ".deepwrite-verify")
    );
  });

  it.each([
    home,
    dirname(home),
    join(appData, "@deepwrite", "desktop"),
    join(home, "Documents", "books"),
    join(home, ".deepwrite")
  ])("refuses a root overlapping real data: %s", (root) => {
    expect(() => resolveRoot({ env: { DWTEST_ROOT: root }, home })).toThrow(
      expect.objectContaining({ code: "guard.unsafe_root" })
    );
  });

  it("rejects malformed environment names", () => {
    expect(() => layoutFor("../x", { env: {}, home })).toThrow(
      expect.objectContaining({ code: "cli.invalid_env" })
    );
  });
});

describe("write guards", () => {
  const layout = layoutFor("default", { env: {}, home });

  it("allows paths inside the environment only", () => {
    expect(insideEnv(layout, join(layout.workspace, "a"))).toBe(
      join(layout.workspace, "a")
    );
    expect(() => insideEnv(layout, join(layout.envRoot, "../other"))).toThrow(
      expect.objectContaining({ code: "guard.outside_env" })
    );
  });

  it("keeps evidence under the evidence root", () => {
    expect(evidencePath(layout, "day-feature/1.png")).toBe(
      join(layout.evidence, "day-feature/1.png")
    );
    expect(() => evidencePath(layout, "../envs/default/x.png")).toThrow(
      expect.objectContaining({ code: "guard.outside_evidence" })
    );
    expect(() => evidencePath(layout, "/tmp/x.png")).toThrow(
      expect.objectContaining({ code: "guard.outside_evidence" })
    );
  });

  it("restricts local backup test dialog paths to the environment", () => {
    expect(
      resolveBackupDialogPaths(layout, {
        save: "backups/out.dwbackup.zip",
        open: join(layout.envRoot, "backups/in.dwbackup.zip")
      })
    ).toEqual({
      savePath: join(layout.envRoot, "backups/out.dwbackup.zip"),
      openPath: join(layout.envRoot, "backups/in.dwbackup.zip")
    });
    expect(resolveBackupDialogPaths(layout, { clear: true })).toEqual({
      savePath: null,
      openPath: null
    });
    expect(() => resolveBackupDialogPaths(layout, {})).toThrow(
      expect.objectContaining({ code: "cli.missing_args" })
    );
    expect(() =>
      resolveBackupDialogPaths(layout, { save: "../other/out.dwbackup.zip" })
    ).toThrow(expect.objectContaining({ code: "guard.outside_env" }));
    expect(() =>
      resolveBackupDialogPaths(layout, { open: "/tmp/out.dwbackup.zip" })
    ).toThrow(expect.objectContaining({ code: "guard.outside_env" }));
  });
});

describe("generated config", () => {
  it("enables external control and approves the CLI client", () => {
    const layout = layoutFor("default", { env: {}, home });
    const files = generatedConfig(layout, "2026-01-01T00:00:00.000Z");
    expect(files["general-settings.json"].externalControlEnabled).toBe(true);
    expect(files["workspace-directory.json"].path).toBe(layout.workspace);
    expect(files["external-control.json"].clients).toEqual([
      { name: "deepwrite-dwtest", approvedAt: "2026-01-01T00:00:00.000Z" }
    ]);
  });
});

describe("launcher program", () => {
  it("passes --noSandbox on Linux and omits it on macOS", () => {
    expect(
      launcherProgram({
        envName: "default",
        idleMinutes: 60,
        cdpPort: 9222,
        inspectPort: 9229,
        platform: "linux"
      })
    ).toContain("--noSandbox");
    expect(
      launcherProgram({
        envName: "default",
        idleMinutes: 60,
        cdpPort: 9222,
        inspectPort: 9229,
        platform: "darwin"
      })
    ).not.toContain("--noSandbox");
  });
});

describe("idle shutdown", () => {
  const limitMs = 60;

  it("stops an unused instance but waits for a running agent, up to a limit", () => {
    const stops = (idleMs, activeRuns) =>
      shouldStopIdle({ idleMs, limitMs, activeRuns });
    expect(stops(59, 0)).toBe(false);
    expect(stops(60, 0)).toBe(true);
    expect(stops(60, 1)).toBe(false);
    expect(stops(180, 1)).toBe(true);
  });

  it("starts counting again after each command", async () => {
    scratch = await mkdtemp(join(tmpdir(), "dwtest-"));
    const layout = layoutFor("default", {
      env: { DWTEST_ROOT: scratch },
      home
    });
    await touchLastUsed(layout);
    expect(await idleFor(layout, 1_000, 5_000)).toBe(4_000);
    await mkdir(layout.envRoot, { recursive: true });
    await touchLastUsed(layout);
    expect(await idleFor(layout, 0)).toBeLessThan(60_000);
  });
});

describe("launchd plist", () => {
  it("escapes XML and drops values launchd cannot hold", () => {
    const plist = launchdPlist({
      label: "com.deepwrite.dwtest.default.0",
      program: ["node", "a&b.mjs"],
      cwd: "/repo",
      env: { SAFE: "<x>", BROKEN: "\u0001" },
      logFile: "/log"
    });
    expect(plist).toContain("<string>a&amp;b.mjs</string>");
    expect(plist).toContain("<key>SAFE</key><string>&lt;x&gt;</string>");
    expect(plist).not.toContain("BROKEN");
  });
});

describe("logs", () => {
  it("reads errors after a mark", async () => {
    scratch = await mkdtemp(join(tmpdir(), "dwtest-"));
    const options = { env: { DWTEST_ROOT: scratch }, home };
    const layout = layoutFor("default", options);
    await mkdir(layout.logs, { recursive: true });
    const logFile = join(layout.logs, "app.log");
    await writeFile(logFile, "old Error: before\n");
    await writeFile(layout.stateFile, JSON.stringify({ logFile, marks: {} }));
    await markLog(layout, "step");
    await writeFile(
      logFile,
      "old Error: before\nok line\n[renderer:error] boom\n"
    );
    expect(
      await readLog(layout, { since: "step", errors: true })
    ).toMatchObject({
      clean: false,
      lines: ["[renderer:error] boom"]
    });
    await expect(readLog(layout, { since: "nope" })).rejects.toMatchObject({
      code: "logs.unknown_mark"
    });
  });
});

describe("cli", () => {
  it("reports unknown commands as JSON with next steps", () => {
    scratch = undefined;
    const result = spawnSync(process.execPath, [CLI, "nope", "x"], {
      encoding: "utf8"
    });
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: false,
      error: { code: "cli.unknown_command" }
    });
  });
});
