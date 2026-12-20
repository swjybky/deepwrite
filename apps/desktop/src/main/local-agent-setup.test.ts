import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import {
  CommandEnvelopeSchema,
  createEnvelope,
  ExternalAgentSelectionSchema,
  ExternalRunAgentInputSchema,
  type LocalAgentProbe,
  type LocalAgentProvider
} from "@deepwrite/contracts";
import {
  localAgentEnv,
  localProgramDirectories
} from "../extras/local-agent-env";
import { LocalAgentSetup } from "./local-agent-setup";
import {
  findLocalProgram,
  localCandidates,
  updateLocalProgram
} from "./local-agent-program";
import { authorizeMainInternalCommand } from "./internal-command-authorizer";

vi.mock("electron", () => ({ session: { fromPartition: vi.fn() } }));
vi.mock("./local-agent-program", async (original) => ({
  ...(await original<typeof import("./local-agent-program")>()),
  findLocalProgram: vi.fn(),
  updateLocalProgram: vi.fn()
}));
vi.mock("./antigravity", async (original) => ({
  ...(await original<typeof import("./antigravity")>()),
  resolveAntigravityProxy: async () => undefined
}));

let directory: string;
const program = {
  version: "1.0.1",
  executable: resolve("bin", "codex"),
  fingerprint: "fingerprint-1"
};
beforeEach(async () => {
  vi.clearAllMocks();
  directory = await mkdtemp(join(tmpdir(), "dw-local-config-"));
  vi.mocked(findLocalProgram).mockResolvedValue(program);
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});
function fixture(provider: LocalAgentProvider) {
  const probe: LocalAgentProbe = {
    state: "ready",
    identity: "private-identity",
    account: "a***",
    models: [
      {
        id: "test",
        name: "Model",
        thoughtLevels: [{ id: "high", name: "High" }]
      }
    ]
  };
  const setup = new LocalAgentSetup(provider, {
    directory,
    choose: async () => program.executable,
    hasRun: () => false,
    async request(target, command) {
      if (
        target === "core" &&
        command.type === "core.antigravity_prepare_runtime"
      )
        return {
          status: "accepted",
          requestId: command.id,
          payload: { cwd: directory, tmp: directory, home: directory }
        };
      if (target !== "agent" || command.type !== "agent.local_inspect")
        throw new Error("Unexpected request.");
      return { status: "accepted", requestId: command.id, payload: probe };
    }
  });
  return { setup, probe, selection: { provider, model: "test" } };
}
it.each(["codex", "claude-code"] as const)(
  "keeps %s off until enabled and checks program, identity and thought level",
  async (provider) => {
    const { setup, probe, selection } = fixture(provider);
    expect((await setup.setup("state")).enabled).toBe(false);
    expect(findLocalProgram).not.toHaveBeenCalled();
    expect(() => setup.requireEnabled(selection)).toThrow();
    const enabled = await setup.setup("enable");
    expect(enabled.state).toBe("ready");
    expect(JSON.stringify(enabled)).not.toContain(program.executable);
    expect(JSON.stringify(enabled)).not.toContain(probe.identity);
    expect(
      await readFile(join(directory, "local-" + provider + ".json"), "utf8")
    ).not.toContain(probe.identity);
    expect(() =>
      setup.requireEnabled({ ...selection, thoughtLevel: "unknown" })
    ).toThrow();
    const run = await setup.beginRun(selection);
    await expect(setup.setup("disable")).rejects.toThrow();
    run.release();
    probe.identity = "next";
    expect((await setup.setup("detect")).state).toBe("changed");
    probe.identity = "different-with-same-masked-label";
    expect((await setup.setup("detect")).state).toBe("changed");
    expect(() => setup.requireEnabled(selection)).toThrow();
    expect((await setup.setup("detect")).state).toBe("ready");
    vi.mocked(findLocalProgram).mockResolvedValueOnce({
      ...program,
      fingerprint: "new"
    });
    await expect(setup.beginRun(selection)).rejects.toThrow();
    probe.state = "offline";
    expect(await setup.setup("detect")).toMatchObject({
      state: "offline",
      models: [{ id: "test" }]
    });
    expect(() => setup.requireEnabled(selection)).toThrow();
    await setup.setup("disable");
    expect((await fixture(provider).setup.setup("state")).enabled).toBe(false);
  }
);
it("updates the Codex CLI before rechecking its local account", async () => {
  const { setup } = fixture("codex");
  await setup.setup("enable");
  await setup.setup("update");
  expect(updateLocalProgram).toHaveBeenCalledWith(
    "codex",
    directory,
    directory,
    undefined
  );
  expect(findLocalProgram).toHaveBeenCalledTimes(2);
});
it("keeps failed quota refreshes usable only for the same verified Claude account", async () => {
  const { setup, probe, selection } = fixture("claude-code");
  const limits = [
    { name: "7d", remaining: 60.7 },
    { name: "7d", scope: "Opus", remaining: 20 }
  ];
  probe.auth = "claude";
  probe.limits = limits;
  const first = await setup.setup("enable");
  expect(first.limits).toEqual(limits);
  probe.limits = [];
  for (const action of ["detect", "detect"] as const) {
    expect(await setup.setup(action)).toMatchObject({
      state: "ready",
      limits,
      staleLimitsAt: first.checkedAt
    });
    expect(setup.requireEnabled(selection).identity).toBe(probe.identity);
  }
  probe.limits = [{ name: "7d", remaining: 50 }];
  const fresh = await setup.setup("detect");
  expect(fresh.staleLimitsAt).toBeUndefined();
  expect(fresh.limits).toEqual(probe.limits);
  probe.identity = "different-account-same-label";
  const changed = await setup.setup("detect");
  expect(changed.state).toBe("changed");
  expect(changed.limits).toBeUndefined();
  probe.limits = [];
  expect((await setup.setup("detect")).limits).toEqual([]);
  expect(
    await readFile(join(directory, "local-claude-code.json"), "utf8")
  ).not.toContain("limits");
});

it("rejects process overrides and keeps account environments separate", () => {
  const dir = resolve("Program Files", "本机");
  const base = {
    PATH: [dir, ".", "", dir, resolve("Editor.app", "Contents", "MacOS")].join(
      delimiter
    ),
    ANTHROPIC_API_KEY: "test",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    CODEX_HOME: resolve("codex-home"),
    NODE_OPTIONS: "test",
    ELECTRON_RUN_AS_NODE: "1",
    HTTPS_PROXY: "inherited",
    AWS_SECRET_ACCESS_KEY: "test"
  };
  expect(localProgramDirectories(base).filter((d) => d === dir)).toHaveLength(
    1
  );
  expect(localProgramDirectories(base)).not.toContain(".");
  expect(
    localCandidates("codex", [dir], true).every((name) =>
      name.endsWith("codex.exe")
    )
  ).toBe(true);
  const a = localAgentEnv(directory, "codex", undefined, base);
  const b = localAgentEnv(
    directory,
    "claude-code",
    "http://127.0.0.1:7777",
    base
  );
  expect(a.CODEX_HOME).toBe(base.CODEX_HOME);
  expect(
    localAgentEnv(directory, "codex", undefined, base, directory).CODEX_HOME
  ).toBe(directory);
  expect(a.ANTHROPIC_API_KEY).toBeUndefined();
  expect(a.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBeUndefined();
  expect(b.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBe("1");
  expect(a.HTTPS_PROXY).toBeUndefined();
  expect(b.CODEX_HOME).toBeUndefined();
  expect(b.ANTHROPIC_API_KEY).toBe("test");
  expect(b.HTTPS_PROXY).toBe("http://127.0.0.1:7777");
  for (const item of [a, b])
    for (const name of [
      "NODE_OPTIONS",
      "ELECTRON_RUN_AS_NODE",
      "AWS_SECRET_ACCESS_KEY"
    ])
      expect(item[name]).toBeUndefined();
});
it("does not expand external control or allow renderer-supplied executable paths", () => {
  for (const provider of ["codex", "claude-code"]) {
    const externalAgent = { provider, model: "model" };
    expect(ExternalAgentSelectionSchema.safeParse(externalAgent).success).toBe(
      true
    );
    expect(
      ExternalAgentSelectionSchema.safeParse({ ...externalAgent, cwd: "/tmp" })
        .success
    ).toBe(false);
    expect(
      ExternalRunAgentInputSchema.safeParse({
        workId: "book-existing",
        message: "write",
        externalAgent
      }).success
    ).toBe(false);
    expect(
      CommandEnvelopeSchema.safeParse(
        createEnvelope(
          "localAgent.setup",
          { provider, action: "enable", executable: "not-from-main" },
          { id: "untrusted" }
        )
      ).success
    ).toBe(false);
  }
});
it("authorizes copy edits only for the exact accepted run and work", () => {
  const command = createEnvelope(
    "core.local_edit_copy",
    {
      workId: "book-1",
      path: "materials/lib/copy.md",
      previous: "a".repeat(64),
      content: "suggestion"
    },
    {
      id: "edit",
      context: { sessionId: "s", runId: "r", resourceId: "book-1" }
    }
  );
  const run = {
    accepted: true,
    sessionId: "s",
    promptRequestId: "prompt",
    localCopies: { workId: "book-1", paths: [command.payload.path] }
  };
  const runs = new Map([["r", run]]);
  const check = () =>
    authorizeMainInternalCommand(
      {
        source: "agent",
        target: "core",
        message: {
          kind: "utility.internal.command.request",
          worker: "agent",
          target: "core",
          requestId: command.id,
          parentRequestId: "prompt",
          timeoutMs: 1000,
          command
        }
      },
      runs
    );
  expect(check()).toBe(true);
  command.payload.path = "materials/lib/other.md";
  expect(check()).toMatchObject({ authorized: false });
  run.localCopies.paths = [command.payload.path];
  run.accepted = false;
  expect(check()).toMatchObject({ authorized: false });
});
