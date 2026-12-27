import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { withTypecheckLock } from "./typecheck-lock.mjs";
import { runTypecheck } from "./typecheck.mjs";

let directory;
let lockOptions;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "typecheck-lock-"));
  lockOptions = {
    lockPath: join(directory, "lock.sqlite"),
    pollMs: 10,
    log: () => {}
  };
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
});

describe("typecheck lock", () => {
  it("never overlaps checks across projects or concurrent runs", async () => {
    await writeFile(
      join(directory, "checker.mjs"),
      `import { appendFileSync } from "node:fs";
appendFileSync("events.log", "start\\n");
setTimeout(() => appendFileSync("events.log", "end\\n"), 60);
`
    );
    const projects = ["a", "b"].map((id) => ({
      id,
      label: id,
      entry: "checker.mjs",
      tsconfig: "tsconfig.json"
    }));
    const run = () =>
      runTypecheck({
        projects,
        incremental: false,
        workspaceRoot: directory,
        parallel: false,
        lockOptions
      });

    const summaries = await Promise.all([run(), run()]);

    expect(summaries.map((summary) => summary.ok)).toEqual([true, true]);
    const events = await readFile(join(directory, "events.log"), "utf8");
    expect(events).toBe("start\nend\n".repeat(4));
  });

  it("is released when the holding process is killed", async () => {
    const moduleUrl = pathToFileURL(
      join(import.meta.dirname, "typecheck-lock.mjs")
    ).href;
    const holder = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { withTypecheckLock } from ${JSON.stringify(moduleUrl)};
await withTypecheckLock(() => new Promise(() => {
  console.log("held");
  setInterval(() => {}, 1000);
}), { lockPath: ${JSON.stringify(lockOptions.lockPath)} });`
      ],
      { stdio: ["ignore", "pipe", "ignore"] }
    );
    await once(holder.stdout, "data");

    let entered = false;
    const waiting = withTypecheckLock(() => {
      entered = true;
    }, lockOptions);
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
    expect(entered).toBe(false);

    holder.kill("SIGKILL");
    await waiting;
    expect(entered).toBe(true);
  });

  it("releases after a failure and still runs when the lock is unusable", async () => {
    await expect(
      withTypecheckLock(() => Promise.reject(new Error("boom")), lockOptions)
    ).rejects.toThrow("boom");
    await expect(withTypecheckLock(() => "next", lockOptions)).resolves.toBe(
      "next"
    );
    await expect(
      withTypecheckLock(() => "ran", { ...lockOptions, lockPath: directory })
    ).resolves.toBe("ran");
  });
});
