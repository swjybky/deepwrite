import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { launchdLabel, launchdPlist } from "./lib/launchd.mjs";
import { testLayout } from "./lib/paths.mjs";

describe("launchd test-instance job", () => {
  it.runIf(process.platform === "darwin")(
    "writes a plist launchd reads back unchanged",
    () => {
      const job = {
        label: "com.deepwrite.test-env.default.0123456789",
        program: ["/usr/bin/node", "/repo/tools/run dev.mjs", "--inspect", "1"],
        cwd: "/repo/apps/desktop",
        env: { PATH: "/usr/bin", QUOTED: `a&b<c>"d'e`, BAD: "x\u0001y" },
        logFile: "/tmp/dev.log"
      };
      const parsed = spawnSync("plutil", ["-convert", "json", "-o", "-", "-"], {
        input: launchdPlist(job),
        encoding: "utf8"
      });

      expect(parsed.status).toBe(0);
      expect(JSON.parse(parsed.stdout)).toEqual({
        Label: job.label,
        ProgramArguments: job.program,
        WorkingDirectory: job.cwd,
        EnvironmentVariables: { PATH: "/usr/bin", QUOTED: job.env.QUOTED },
        StandardOutPath: job.logFile,
        StandardErrorPath: job.logFile,
        RunAtLoad: true,
        AbandonProcessGroup: true,
        ProcessType: "Interactive"
      });
    }
  );

  it("gives each test root its own label", () => {
    const one = testLayout("default", {
      env: { DEEPWRITE_TEST_ROOT: "/tmp/root-one" }
    });
    const two = testLayout("default", {
      env: { DEEPWRITE_TEST_ROOT: "/tmp/root-two" }
    });

    expect(launchdLabel(one)).toMatch(
      /^com\.deepwrite\.test-env\.default\.[0-9a-f]{10}$/u
    );
    expect(launchdLabel(one)).not.toBe(launchdLabel(two));
  });
});
