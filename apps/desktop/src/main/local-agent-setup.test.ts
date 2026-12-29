import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
import { UtilityCommandTimeoutError } from "./supervisor";
import { fetchAntigravity, resolveAntigravityProxy } from "./antigravity";
import { inspectPiSubagents, installPiSubagents } from "./local-pi-subagents";
import { loginPiChatGPT } from "./local-pi-oauth";
import {
  findLocalProgram,
  localCandidates,
  updateLocalProgram
} from "./local-agent-program";
import { authorizeMainInternalCommand } from "./internal-command-authorizer";

vi.mock("electron", () => ({ session: { fromPartition: vi.fn() } }));
vi.mock("./local-pi-subagents", () => ({
  inspectPiSubagents: vi.fn(),
  installPiSubagents: vi.fn()
}));
vi.mock("./local-pi-oauth", async (original) => ({
  ...(await original<typeof import("./local-pi-oauth")>()),
  loginPiChatGPT: vi.fn()
}));
vi.mock("./local-agent-program", async (original) => ({
  ...(await original<typeof import("./local-agent-program")>()),
  findLocalProgram: vi.fn(),
  updateLocalProgram: vi.fn()
}));
vi.mock("./antigravity", async (original) => ({
  ...(await original<typeof import("./antigravity")>()),
  fetchAntigravity: vi.fn(async () => new Response("ok")),
  resolveAntigravityProxy: vi.fn(async () => undefined)
}));

let directory: string;
const program = {
  version: "1.0.1",
  executable: resolve("bin", "codex"),
  fingerprint: "fingerprint-1"
};
beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(loginPiChatGPT).mockReset();
  vi.mocked(resolveAntigravityProxy).mockReset().mockResolvedValue(undefined);
  directory = await mkdtemp(join(tmpdir(), "dw-local-config-"));
  vi.stubEnv("PI_CODING_AGENT_DIR", join(directory, "pi"));
  vi.stubEnv("CODEX_HOME", join(directory, "codex"));
  vi.mocked(inspectPiSubagents)
    .mockReset()
    .mockResolvedValue({
      status: { state: "ready", version: "0.91.0" },
      path: join(directory, "pi-subagents")
    });
  vi.mocked(installPiSubagents).mockReset().mockResolvedValue(undefined);
  vi.mocked(findLocalProgram).mockResolvedValue(program);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});
function fixture(
  provider: LocalAgentProvider,
  beforeRequest?: (type: string, payload: unknown) => void,
  activeCodexDir?: () => Promise<string | undefined>
) {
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
    ...(activeCodexDir ? { activeCodexDir } : {}),
    choose: async () => program.executable,
    hasRun: () => false,
    openExternal: vi.fn(async () => {}),
    async request(target, command) {
      beforeRequest?.(command.type, command.payload);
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
it.each(["codex", "claude-code", "pi"] as const)(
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
it("prepares Pi without the Antigravity account and keeps local failures distinct from connectivity", async () => {
  const { setup } = fixture("pi", (type, payload) => {
    if (
      type === "core.antigravity_prepare_runtime" &&
      (payload as { agent?: string }).agent !== "pi"
    )
      throw new Error("Antigravity configuration unavailable");
  });
  expect(await setup.setup("enable")).toMatchObject({
    state: "ready",
    version: program.version
  });
  const broken = fixture("pi", () => {
    throw new Error("local filesystem");
  });
  expect((await broken.setup.setup("enable")).state).toBe("unavailable");
});

it("keeps Pi login and plugin detection independent of a broken Codex account index", async () => {
  const { setup } = fixture("pi", undefined, async () => {
    throw new Error("invalid Codex index");
  });
  expect(await setup.setup("enable")).toMatchObject({
    state: "ready",
    pi: { codexAuthReuse: "unavailable", subagents: { state: "ready" } }
  });
});

it("reports utility timeouts separately from network errors", async () => {
  const { setup } = fixture("pi", (type) => {
    if (type === "agent.local_inspect")
      throw new UtilityCommandTimeoutError("inspect");
  });
  expect(await setup.setup("enable")).toMatchObject({
    version: program.version,
    state: "timeout",
    pi: { subagents: { state: "ready" } }
  });
});

it("keeps fresh Pi version and plugin state when the first inspection fails, without enabling runs", async () => {
  const { setup, selection } = fixture("pi", (type) => {
    if (type === "agent.local_inspect")
      throw new Error("Invalid local response");
  });
  expect(await setup.setup("enable")).toMatchObject({
    version: program.version,
    state: "unavailable",
    pi: { subagents: { state: "ready", version: "0.91.0" } }
  });
  expect(() => setup.requireEnabled(selection)).toThrow();
});

it("keeps the plugin result on a first offline response and lets users retry sign-in", async () => {
  const { setup, probe } = fixture("pi");
  probe.state = "offline";
  expect(await setup.setup("enable")).toMatchObject({
    state: "offline",
    version: program.version,
    pi: { subagents: { state: "ready" } },
    models: []
  });
  probe.state = "ready";
  expect((await setup.setup("login-chatgpt")).state).toBe("ready");
});

it("routes Pi, npm and ChatGPT sign-in independently and honors the switch on redetection", async () => {
  vi.mocked(resolveAntigravityProxy).mockImplementation(async (enabled, url) =>
    !enabled
      ? undefined
      : url === "https://registry.npmjs.org/"
        ? "http://npm.local:7890"
        : "socks5h://pi.local:1234"
  );
  const launches: unknown[] = [];
  const { setup } = fixture("pi", (type, payload) => {
    if (type === "agent.local_inspect") launches.push(payload);
  });
  vi.mocked(loginPiChatGPT).mockImplementation(async ({ fetch }) => {
    await fetch("https://auth.openai.com/oauth/token", {});
  });
  for (const enabled of [true, false]) {
    vi.mocked(inspectPiSubagents).mockResolvedValueOnce({
      status: { state: "missing" }
    });
    await setup.setup(enabled ? "enable" : "proxy-off");
    expect(launches.at(-1)).toMatchObject({
      proxyUrl: enabled ? "socks5h://pi.local:1234" : undefined
    });
    expect(installPiSubagents).toHaveBeenLastCalledWith(
      expect.objectContaining({
        proxyUrl: enabled ? "http://npm.local:7890" : undefined
      })
    );
    await setup.setup("login-chatgpt");
    expect(fetchAntigravity).toHaveBeenLastCalledWith(
      "https://auth.openai.com/oauth/token",
      {},
      enabled
    );
    await setup.setup("update");
    expect(updateLocalProgram).toHaveBeenLastCalledWith(
      "pi",
      directory,
      directory,
      enabled ? "http://npm.local:7890" : undefined,
      program.executable
    );
  }
  expect(resolveAntigravityProxy).toHaveBeenCalledWith(
    true,
    "https://chatgpt.com/"
  );
});

it("resolves Pi writing proxies by the selected model provider and custom baseUrl instead of always querying ChatGPT", async () => {
  const piDir = join(directory, "pi");
  await mkdir(piDir, { recursive: true });
  await writeFile(
    join(piDir, "models.json"),
    JSON.stringify({
      providers: {
        inhouse: {
          baseUrl: "https://relay.internal.example:8443/v1",
          models: [
            { id: "api/plain" },
            {
              id: "special",
              baseUrl: "https://special.relay.example/v1/chat?token=secret"
            }
          ]
        },
        openai: {
          baseUrl: "https://cn-mirror.example/v1"
        }
      }
    })
  );
  const { setup, probe } = fixture("pi");
  probe.models = [
    { id: "openai-codex/gpt", name: "GPT", thoughtLevels: [] },
    { id: "deepseek/deepseek-chat", name: "DeepSeek", thoughtLevels: [] },
    { id: "anthropic/claude-sonnet", name: "Claude", thoughtLevels: [] },
    { id: "inhouse/api/plain", name: "Inhouse", thoughtLevels: [] },
    { id: "inhouse/special", name: "Special", thoughtLevels: [] },
    { id: "openai/gpt-custom", name: "OpenAI Mirror", thoughtLevels: [] },
    { id: "future-ext/model-a", name: "Future Extension", thoughtLevels: [] },
    { id: "unknown/model-x", name: "Unknown", thoughtLevels: [] }
  ];
  probe.proxyTargets = {
    "future-ext/model-a": "https://probed.provider.example/"
  };

  // Policy A: ChatGPT proxied, domestic/internal direct, Anthropic & special on distinct proxies.
  vi.mocked(resolveAntigravityProxy).mockImplementation(
    async (enabled, url) => {
      if (!enabled) return undefined;
      switch (url) {
        case "https://chatgpt.com/":
          return "http://chatgpt-proxy.local:7890";
        case "https://api.deepseek.com/":
        case "https://relay.internal.example:8443/":
        case "https://cn-mirror.example/":
          return undefined;
        case "https://api.anthropic.com/":
          return "socks5h://anthropic-proxy.local:1080";
        case "https://special.relay.example/":
          return "http://special-proxy.local:8888";
        case "https://probed.provider.example/":
          return "http://probed-proxy.local:9001";
        default:
          return "http://unexpected.local:9999";
      }
    }
  );

  const enabledState = await setup.setup("enable");
  expect(enabledState).not.toHaveProperty("proxyTargets");
  expect(
    await readFile(join(directory, "local-pi.json"), "utf8")
  ).not.toContain("probed.provider.example");

  const cases = [
    [
      "openai-codex/gpt",
      "https://chatgpt.com/",
      "http://chatgpt-proxy.local:7890"
    ],
    ["deepseek/deepseek-chat", "https://api.deepseek.com/", undefined],
    [
      "anthropic/claude-sonnet",
      "https://api.anthropic.com/",
      "socks5h://anthropic-proxy.local:1080"
    ],
    ["inhouse/api/plain", "https://relay.internal.example:8443/", undefined],
    [
      "inhouse/special",
      "https://special.relay.example/",
      "http://special-proxy.local:8888"
    ],
    ["openai/gpt-custom", "https://cn-mirror.example/", undefined],
    [
      "future-ext/model-a",
      "https://probed.provider.example/",
      "http://probed-proxy.local:9001"
    ],
    [
      "unknown/model-x",
      "https://chatgpt.com/",
      "http://chatgpt-proxy.local:7890"
    ]
  ] as const;

  for (const [model, expectedUrl, expectedProxy] of cases) {
    vi.mocked(resolveAntigravityProxy).mockClear();
    const run = await setup.beginRun({ provider: "pi", model });
    try {
      expect(resolveAntigravityProxy).toHaveBeenCalledExactlyOnceWith(
        true,
        expectedUrl
      );
      expect(run.launch.proxyUrl).toBe(expectedProxy);
    } finally {
      run.release();
    }
  }

  // Opposite policy B: ChatGPT DIRECT while DeepSeek requires a proxy.
  vi.mocked(resolveAntigravityProxy).mockImplementation(
    async (enabled, url) => {
      if (!enabled) return undefined;
      if (url === "https://chatgpt.com/") return undefined;
      if (url === "https://api.deepseek.com/")
        return "http://deepseek-proxy.local:7891";
      return undefined;
    }
  );

  const deepseekRun = await setup.beginRun({
    provider: "pi",
    model: "deepseek/deepseek-chat"
  });
  try {
    expect(deepseekRun.launch.proxyUrl).toBe(
      "http://deepseek-proxy.local:7891"
    );
  } finally {
    deepseekRun.release();
  }

  const chatgptRun = await setup.beginRun({
    provider: "pi",
    model: "openai-codex/gpt"
  });
  try {
    expect(chatgptRun.launch.proxyUrl).toBeUndefined();
  } finally {
    chatgptRun.release();
  }

  // Respects proxy-off even for a proxied provider.
  await setup.setup("proxy-off");
  vi.mocked(resolveAntigravityProxy).mockClear();
  const directRun = await setup.beginRun({
    provider: "pi",
    model: "deepseek/deepseek-chat"
  });
  try {
    expect(resolveAntigravityProxy).toHaveBeenCalledExactlyOnceWith(
      false,
      "https://api.deepseek.com/"
    );
    expect(directRun.launch.proxyUrl).toBeUndefined();
  } finally {
    directRun.release();
  }
});

it("prepares a missing Pi extension automatically and keeps it current with CLI upgrades", async () => {
  const { setup } = fixture("pi");
  vi.mocked(inspectPiSubagents).mockResolvedValueOnce({
    status: { state: "missing" }
  });
  expect((await setup.setup("enable")).pi).toMatchObject({
    subagents: { state: "ready", version: "0.91.0" }
  });
  expect(installPiSubagents).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      executable: program.executable,
      update: false,
      agentDir: join(directory, "pi")
    })
  );
  await setup.setup("detect");
  expect(installPiSubagents).toHaveBeenCalledTimes(1);
  await setup.setup("update");
  expect(updateLocalProgram).toHaveBeenCalledWith(
    "pi",
    directory,
    directory,
    undefined,
    program.executable
  );
  expect(installPiSubagents).toHaveBeenLastCalledWith(
    expect.objectContaining({ update: true })
  );
  expect(installPiSubagents).toHaveBeenCalledTimes(2);
  vi.mocked(findLocalProgram).mockResolvedValueOnce({
    ...program,
    version: "1.12.0"
  });
  await setup.setup("detect");
  expect(installPiSubagents).toHaveBeenCalledTimes(3);
});

it("rechecks a cached Pi installation without silently accepting a different account", async () => {
  const { setup, selection, probe } = fixture("pi");
  await setup.setup("enable");
  probe.identity = "external-login";
  vi.mocked(inspectPiSubagents).mockResolvedValueOnce({
    status: { state: "missing" }
  });
  expect(await setup.setup("state")).toMatchObject({
    state: "changed",
    models: [],
    pi: { subagents: { state: "ready" } }
  });
  expect(installPiSubagents).toHaveBeenCalledOnce();
  expect((await setup.setup("state")).state).toBe("changed");
  expect(() => setup.requireEnabled(selection)).toThrow();
  expect((await setup.setup("detect")).state).toBe("ready");
});

it("does not block solo writing after an install error, retries for concurrent teams only once", async () => {
  const { setup, selection } = fixture("pi");
  vi.mocked(inspectPiSubagents).mockResolvedValueOnce({
    status: { state: "missing" }
  });
  vi.mocked(installPiSubagents).mockRejectedValueOnce(new Error("offline"));
  const enabled = await setup.setup("enable");
  expect(enabled).toMatchObject({
    state: "ready",
    pi: { subagents: { state: "failed" } }
  });
  const a = await setup.beginRun(selection);
  const b = await setup.beginRun(selection);
  expect(installPiSubagents).toHaveBeenCalledTimes(1);
  vi.mocked(inspectPiSubagents).mockResolvedValueOnce({
    status: { state: "missing" }
  });
  const plugins = await Promise.all([a.preparePiTeam(), b.preparePiTeam()]);
  expect(plugins).toEqual([
    join(directory, "pi-subagents"),
    join(directory, "pi-subagents")
  ]);
  expect(installPiSubagents).toHaveBeenCalledTimes(2);
  a.release();
  b.release();
  expect((await setup.setup("state")).pi?.subagents.state).toBe("ready");
});

it("refreshes the model picker immediately after a successful independent Pi sign-in", async () => {
  const { setup, probe } = fixture("pi");
  await setup.setup("enable");
  vi.mocked(loginPiChatGPT).mockImplementationOnce(async (options) => {
    expect(options.agentDir).toBe(join(directory, "pi"));
    expect(options.signal.aborted).toBe(false);
    expect(options.revision).toBeTruthy();
    probe.identity = "independent-account";
    probe.auth = "openai-codex";
    probe.account = "t***@e***";
    probe.models = [{ id: "openai-codex/gpt", name: "GPT", thoughtLevels: [] }];
  });
  const signedIn = await setup.setup("login-chatgpt");
  expect(signedIn).toMatchObject({
    state: "ready",
    account: probe.account,
    models: probe.models
  });
  expect(signedIn).not.toHaveProperty("identity");
  expect(
    setup.requireEnabled({ provider: "pi", model: "openai-codex/gpt" }).identity
  ).toBe(probe.identity);
});

it("gates Pi-only actions and permits cancellation while an independent login is pending", async () => {
  const { setup } = fixture("pi");
  const other = fixture("codex").setup;
  for (const action of [
    "login-chatgpt",
    "reuse-codex-auth",
    "install-subagents"
  ] as const) {
    await expect(other.setup(action)).rejects.toThrow();
    await expect(setup.setup(action)).rejects.toThrow();
  }
  await setup.setup("enable");
  vi.mocked(loginPiChatGPT).mockImplementationOnce(
    ({ signal }) =>
      new Promise<void>((_, reject) => {
        signal.addEventListener(
          "abort",
          () => reject(new Error("private authorization code")),
          { once: true }
        );
      })
  );
  const pending = setup.setup("login-chatgpt");
  await vi.waitFor(() => expect(loginPiChatGPT).toHaveBeenCalledOnce());
  await expect(setup.setup("reuse-codex-auth")).rejects.toThrow();
  const failed = expect(pending).rejects.toMatchObject({
    reason: "cancelled",
    message: "Pi setup failed."
  });
  await setup.setup("cancel-login");
  await failed;
  expect((await setup.setup("state")).state).toBe("ready");
});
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
  for (const provider of ["codex", "claude-code", "pi"]) {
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
