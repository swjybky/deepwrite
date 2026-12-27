import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AcpConnection } from "./antigravity-acp";
import {
  acquireAntigravityHost,
  closeIdleAntigravityHosts,
  releaseAntigravityHost
} from "./antigravity-host";

vi.mock("./antigravity-acp", () => ({
  closeAntigravityConnections: vi.fn(),
  AcpConnection: class {
    isClosed = false;
    onClose?: AcpConnection["onClose"];
    async close() {
      if (this.isClosed) return;
      this.isClosed = true;
      this.onClose?.();
    }
  }
}));

const tools = [{ name: "read", description: "Read", inputSchema: {} }];
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), "dw-host-"));
});
afterEach(async () => {
  vi.useRealTimers();
  await closeIdleAntigravityHosts();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
});

function launch(workId: string, overrides: { home?: string } = {}) {
  return {
    provider: "antigravity" as const,
    workId,
    cwd: join(root, workId),
    tmp: root,
    home: root,
    sessionsFile: join(root, "sessions.json"),
    bridgeCommand: "synthetic-command",
    bridgeEntry: "synthetic-bridge",
    executable: "synthetic-executable",
    ...overrides
  };
}
async function writeManifest(
  workId: string,
  files: { path: string; kind: string; sha256: string }[]
) {
  await mkdir(join(root, workId, ".deepwrite"), { recursive: true });
  await writeFile(
    join(root, workId, ".deepwrite", "manifest.json"),
    JSON.stringify({ version: 1, workId, files })
  );
}
/** Finishes one turn and returns the process it ran in. */
async function turn(input: ReturnType<typeof launch>, list = tools) {
  const host = await acquireAntigravityHost(input, list);
  await releaseAntigravityHost(host, true);
  return host;
}

it("never shares a process between works or concurrent turns", async () => {
  const first = await acquireAntigravityHost(launch("one"), tools);
  const second = await acquireAntigravityHost(launch("one"), tools);
  expect(second).not.toBe(first);
  await releaseAntigravityHost(first, true);
  await releaseAntigravityHost(second, true);
  const other = await turn(launch("two"));
  expect([first, second]).not.toContain(other);
});

it("replaces a process when its account, tools or skills changed", async () => {
  const skill = {
    path: ".agent/skills/tone/SKILL.md",
    kind: "skill",
    sha256: "a"
  };
  await writeManifest("one", [skill]);
  const first = await turn(launch("one"));
  expect(await turn(launch("one"))).toBe(first);

  // Rules and materials are read again on every turn.
  await writeManifest("one", [
    skill,
    { path: ".agent/rules/deepwrite.md", kind: "fixed", sha256: "b" },
    { path: "素材/人物/阿宁.md", kind: "material", sha256: "c" }
  ]);
  expect(await turn(launch("one"))).toBe(first);

  await writeManifest("one", [{ ...skill, sha256: "d" }]);
  const second = await turn(launch("one"));
  expect(second).not.toBe(first);
  expect(first.acp.isClosed).toBe(true);

  await mkdir(join(root, "other"));
  const third = await turn(launch("one", { home: join(root, "other") }));
  expect(third).not.toBe(second);
  const edit = { name: "edit", description: "Edit", inputSchema: {} };
  expect(
    await turn(launch("one", { home: join(root, "other") }), [...tools, edit])
  ).not.toBe(third);
});

it("keeps idle processes for the two latest works only", async () => {
  const one = await turn(launch("one"));
  const two = await turn(launch("two"));
  const three = await turn(launch("three"));
  await vi.waitFor(() => expect(one.acp.isClosed).toBe(true));
  expect([two.acp.isClosed, three.acp.isClosed]).toEqual([false, false]);
});

it("closes a process that stays idle, but not one in use", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const host = await turn(launch("one"));
  vi.advanceTimersByTime(14 * 60_000);
  expect(await acquireAntigravityHost(launch("one"), tools)).toBe(host);
  vi.advanceTimersByTime(60 * 60_000);
  expect(host.acp.isClosed).toBe(false);
  await releaseAntigravityHost(host, true);
  vi.advanceTimersByTime(16 * 60_000);
  vi.useRealTimers();
  await vi.waitFor(() => expect(host.acp.isClosed).toBe(true));
});

it("does not hand out a process that exited or was not kept", async () => {
  const first = await turn(launch("one"));
  await first.acp.close();
  const second = await acquireAntigravityHost(launch("one"), tools);
  expect(second).not.toBe(first);
  await releaseAntigravityHost(second, false);
  expect(second.acp.isClosed).toBe(true);
  expect(await turn(launch("one"))).not.toBe(second);
});
