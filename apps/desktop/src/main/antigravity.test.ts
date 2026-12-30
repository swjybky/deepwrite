import {
  CommandEnvelopeSchema,
  createDwPresetSubagent,
  createEnvelope,
  DW_PRESET_FORMAT,
  DW_PRESET_SCHEMA_VERSION,
  type AntigravitySetupState,
  type AntigravityUsageResult,
  type CommandEnvelope,
  type CommandResult,
  type DwPreset
} from "@deepwrite/contracts";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";
import { shortWorkspace } from "../../../../packages/pi-runtime-adapter/src/short-agent-tools.test-support";
import { workspace as longWorkspaceFixture } from "../../../../packages/pi-runtime-adapter/src/long-agent-tools.test-support";
import {
  mappedSubagents,
  prepareAntigravityMapping
} from "../utilities/antigravity-mapping";
import { agentProjectFiles } from "../utilities/work-mapping-agents";
import {
  catalogFixture,
  FolderCatalogStore
} from "../utilities/folder-catalog-store.test-support";
import * as antigravity from "./antigravity";
import {
  antigravityToolRoot,
  type AntigravityDetection
} from "./antigravity-executable";
import {
  fakeLoginProcess,
  googleLoginLink
} from "./antigravity-login.test-support";
import { AntigravitySetup } from "./antigravity-setup";
import { handleAntigravitySetupCommand } from "./ipc/antigravity-commands";
import { preparePresetManagementRunContext } from "./preset-management-run-context";
import type { IpcCommandContext } from "./ipc/command-types";
import { releaseConversationRun } from "./ipc/conversation-operation-guard";
import { handleSessionCommands } from "./ipc/session-commands";
import { setNativeLanguage } from "./native-i18n";
import { LongAgentConfigStore } from "./long-agent-config-store";
import { WorkspaceAgentConfigStore } from "./workspace-agent-config-store";

const workspace = shortWorkspace();
const longWorkspace = {
  ...longWorkspaceFixture("long", "draft", "chapter_one"),
  agentsMd: "Use the chapter continuity notes."
};
const mapping = {
  workId: workspace.id,
  cwd: "/test/antigravity/works/short-tool-test",
  home: "/test/antigravity/home",
  tmp: "/test/antigravity/tmp",
  sessionsFile: "/test/antigravity/sessions.json"
};
let root: string;
let store: WorkspaceAgentConfigStore;
const model = {
  id: "test-antigravity-model",
  name: "Synthetic model",
  thoughtLevels: []
};
const selection = { provider: "antigravity" as const, model: model.id };
const fetchedAt = "2026-11-29T08:00:00.000Z";

function setupFixture(
  overrides: Partial<ConstructorParameters<typeof AntigravitySetup>[0]> = {}
) {
  const executable = {
    state: "ready" as const,
    path: join(root, "synthetic-bin"),
    fingerprint: "a".repeat(64),
    version: "1.5.20",
    supportsLogin: true,
    source: "local" as const
  };
  const discover = vi.fn<() => Promise<AntigravityDetection>>(
    async () => executable
  );
  const catalog = vi.fn(async (): Promise<unknown> => ({
    state: "ready",
    models: [model]
  }));
  const verify = vi.fn(async (): Promise<unknown> => ({ state: "verified" }));
  const request = vi.fn(
    async (
      _target: "core" | "agent",
      command: CommandEnvelope
    ): Promise<CommandResult> => ({
      status: "accepted",
      requestId: command.id,
      payload:
        command.type === "core.antigravity_prepare_runtime"
          ? mapping
          : command.type === "agent.antigravity_verify_account"
            ? await verify()
            : command.type === "agent.antigravity_release"
              ? { ok: true }
              : await catalog()
    })
  );
  const fetch = vi.fn(async () => {
    throw new Error("Unexpected network request");
  });
  const now = vi.fn(() => Date.parse(fetchedAt));
  const events: AntigravitySetupState[] = [];
  const setup = new AntigravitySetup({
    userDataPath: root,
    discover,
    env: {},
    request,
    now,
    changed: (state) => events.push(state),
    resolveProxy: async () => undefined,
    hasRun: () => false,
    fetch,
    ...overrides
  });
  return {
    setup,
    request,
    discover,
    executable,
    verify,
    catalog,
    fetch,
    now,
    events
  };
}

function commandContext(
  setup: AntigravitySetup,
  request: antigravity.AntigravityUtilityRequest
) {
  return {
    setup,
    request,
    requireWorkspaceAgentConfigStore: () => store,
    requireLongAgentConfigStore: () => new LongAgentConfigStore(root),
    mainFrame: true,
    verificationAllowed: true,
    runForVerification: vi.fn(async () => undefined)
  };
}

function promptCommand(
  sessionId: string,
  workType: "short" | "long" = "short"
) {
  return CommandEnvelopeSchema.parse(
    createEnvelope(
      "session.prompt",
      {
        sessionId,
        message: "Update the mapped notes.",
        workspaceContext:
          workType === "long"
            ? { longWorkspace }
            : { shortWorkspace: workspace },
        ...(workType === "long" ? { agentTeamMode: "team" } : {}),
        externalAgent: selection
      },
      { id: "prompt_antigravity", context: { sessionId } }
    )
  );
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "deepwrite-antigravity-main-"));
  store = new WorkspaceAgentConfigStore(root);
});

afterEach(async () => {
  vi.restoreAllMocks();
  setNativeLanguage("zh-CN", "zh-CN");
  await rm(root, { recursive: true, force: true });
});

async function saveShortPrompt(systemPrompt: string) {
  const { defaultPlotStageIds, agents } = await store.list("short");
  const { id, welcomeShortcuts, readAccess } = agents[0]!;
  await store.save({
    workspaceType: "short",
    defaultPlotStageIds,
    agents: [{ id, systemPrompt, welcomeShortcuts, readAccess }]
  });
}

async function readRules(cwd: string) {
  const directory = join(cwd, ".agent", "rules");
  const files = (await readdir(directory)).sort();
  return (
    await Promise.all(
      files.map((name) => readFile(join(directory, name), "utf8"))
    )
  ).join("\n");
}

it("prepares the first model selection with the saved short profile and no workspace snapshot", async () => {
  setNativeLanguage("zh-CN", "en-US");
  await saveShortPrompt("初次准备的自定义短篇提示词");
  const command = CommandEnvelopeSchema.parse(
    createEnvelope(
      "antigravity.prepareWork",
      { workId: workspace.id },
      {
        id: "prepare_antigravity"
      }
    )
  );
  assert(command.type === "antigravity.prepareWork");
  const request = vi.fn(async (_target: string, command: CommandEnvelope) => ({
    status: "accepted" as const,
    requestId: command.id,
    payload: mapping
  }));

  const { setup } = setupFixture();
  setup.setEnabled(true);
  await setup.detect();
  await expect(
    handleAntigravitySetupCommand(commandContext(setup, request), command)
  ).resolves.toEqual({
    status: "accepted",
    requestId: command.id,
    payload: mapping
  });
  expect(request).toHaveBeenCalledExactlyOnceWith(
    "core",
    expect.objectContaining({
      type: "core.antigravity_prepare_work",
      payload: expect.objectContaining({
        workId: workspace.id,
        instructions: expect.stringMatching(/^初次准备的自定义短篇提示词/u),
        rules: expect.stringContaining("由用户确认是否写回来源库"),
        members: []
      })
    }),
    60_000
  );
});

it("refreshes the mapping with the current profile and prompt locale before each turn", async () => {
  const sessionId = "antigravity_test_session";
  const runId = "antigravity_test_run";
  const { setup, request } = setupFixture();
  setup.setEnabled(true);
  await setup.catalog("refresh");
  request.mockClear();
  vi.spyOn(antigravity, "resolveAntigravityProxy").mockResolvedValue(undefined);
  const requestCommand = vi.fn(
    async (
      _target: string,
      command: CommandEnvelope
    ): Promise<CommandResult> => {
      if (command.type === "core.antigravity_prepare_work") {
        return { status: "accepted", requestId: command.id, payload: mapping };
      }
      assert(command.type === "agent.prompt");
      return {
        status: "accepted",
        requestId: command.id,
        payload: {
          sessionId,
          runId,
          runtime: {
            mode: "provider",
            provider: "antigravity",
            model: model.id
          },
          acceptedAt: "2026-11-28T00:00:00.000Z"
        }
      };
    }
  );
  const ctx = {
    activeRuns: new Map(),
    terminalRuns: new Set(),
    pendingUsageContexts: new Map(),
    supervisor: { requestCommand },
    requireWorkspaceAgentConfigStore: () => store,
    antigravity: setup,
    antigravityBridgeEntry: "/test/antigravity-bridge.js"
  } as unknown as IpcCommandContext & {
    antigravity: AntigravitySetup;
    antigravityBridgeEntry: string;
  };
  const command = promptCommand(sessionId);

  for (const [locale, systemPrompt, writeback] of [
    ["zh-CN", "当轮提示词", "回写卡"],
    ["en-US", "Updated custom prompt", "writeback card"]
  ] as const) {
    setNativeLanguage(locale, locale);
    await saveShortPrompt(systemPrompt);
    requestCommand.mockClear();
    await expect(handleSessionCommands(ctx, command)).resolves.toMatchObject({
      status: "accepted"
    });

    expect(requestCommand).toHaveBeenCalledTimes(2);
    const [core, prepare] = requestCommand.mock.calls[0]!;
    const [agent, prompt] = requestCommand.mock.calls[1]!;
    assert(
      prepare.type === "core.antigravity_prepare_work" &&
        prepare.payload.workType === "short"
    );
    assert(prompt.type === "agent.prompt");
    expect([core, agent]).toEqual(["core", "agent"]);
    expect(prepare.payload.workId).toBe(workspace.id);
    const { instructions, rules } = prepare.payload;
    expect(instructions.startsWith(systemPrompt)).toBe(true);
    expect(instructions.endsWith(rules)).toBe(true);
    expect(instructions).not.toMatch(/委派时|delegation prompt/u);
    expect(prepare.payload.members).toEqual([]);
    expect(rules).toMatch(/按单智能体模式工作|Work as a single agent/u);
    expect(rules).toMatch(/尽量不出现文件路径|avoid file paths/u);
    for (const term of [
      "素材/",
      "素材/INDEX.md",
      ".agent/skills/",
      writeback,
      "deepwrite MCP",
      "AGENTS.md",
      ".agent/rules",
      ".agent/agents",
      ".deepwrite"
    ])
      expect(rules).toContain(term);
    expect(prompt.payload.promptLocale).toBe(locale);
    expect(prompt.payload.externalAgentRuntime).toMatchObject(mapping);
    ctx.activeRuns.delete(runId);
    releaseConversationRun(ctx.activeRuns, sessionId, prompt.id);
  }
  expect(request).not.toHaveBeenCalled();
});

it("starts a long Antigravity run with the current profile, scoped materials and the bound team", async () => {
  const sessionId = "long_antigravity_session";
  const runId = "long_antigravity_run";
  const { setup } = setupFixture();
  setup.setEnabled(true);
  await setup.catalog("refresh");
  setNativeLanguage("en-US", "en-US");
  vi.spyOn(antigravity, "resolveAntigravityProxy").mockResolvedValue(undefined);
  const longStore = new LongAgentConfigStore(root);
  const { id, readAccess, welcomeShortcuts } = await longStore.resolve("long");
  const systemPrompt = "Custom synthetic long instructions";
  await longStore.save({
    workspaceType: "long",
    agents: [{ id, systemPrompt, readAccess, welcomeShortcuts }]
  });
  const longMapping = { ...mapping, workId: longWorkspace.bookId };
  const requestCommand = vi.fn(
    async (
      _target: string,
      command: CommandEnvelope
    ): Promise<CommandResult> => {
      let payload: unknown;
      if (command.type === "catalog.queryMaterials") {
        payload = { status: "ok", entries: [], total: 0, notices: [] };
      } else if (command.type === "core.antigravity_prepare_work") {
        payload = longMapping;
      } else {
        assert(command.type === "agent.prompt");
        payload = {
          sessionId,
          runId,
          runtime: {
            mode: "provider",
            provider: "antigravity",
            model: model.id
          },
          acceptedAt: fetchedAt
        };
      }
      return { status: "accepted", requestId: command.id, payload };
    }
  );
  const resolveTeam = vi.fn(async () => ({
    usage: [
      {
        teamName: "Editorial",
        instructions: "Review only on request.",
        memberIds: ["draft_reviewer"]
      }
    ],
    parallelSubagents: false,
    members: [
      {
        id: "chapter_writer",
        name: "Chapter writer",
        description: "Writes chapters",
        systemPrompt: "Write the chapter",
        enabled: true,
        agentMode: "standard",
        modelMode: "inherit"
      },
      {
        id: "draft_reviewer",
        name: "Draft reviewer",
        description: "Reviews drafts",
        systemPrompt: "Review the draft",
        enabled: true,
        agentMode: "pure-read",
        modelMode: "inherit"
      }
    ]
  }));
  const requireAgentTeamConfigStore = () => ({ resolve: resolveTeam });
  const ctx = {
    activeRuns: new Map(),
    terminalRuns: new Set(),
    pendingUsageContexts: new Map(),
    supervisor: { requestCommand },
    requireLongAgentConfigStore: () => longStore,
    requireAgentTeamConfigStore,
    antigravity: setup,
    antigravityBridgeEntry: "/test/antigravity-bridge.js"
  } as unknown as IpcCommandContext & {
    antigravity: AntigravitySetup;
    antigravityBridgeEntry: string;
  };
  const command = promptCommand(sessionId, "long");
  await expect(handleSessionCommands(ctx, command)).resolves.toMatchObject({
    status: "accepted"
  });
  const [query, prepare, prompt] = requestCommand.mock.calls.map(
    ([, request]) => request
  );
  assert(query?.type === "catalog.queryMaterials");
  assert(prepare?.type === "core.antigravity_prepare_work");
  assert(prompt?.type === "agent.prompt");
  const scope = {
    bookType: "long",
    bookId: longWorkspace.bookId,
    stageId: "draft"
  };
  expect(query.payload).toMatchObject({ scope, mode: "list" });
  expect(prepare.payload).toMatchObject({
    workType: "long",
    workId: longWorkspace.bookId,
    instructions: expect.stringMatching(/^Custom synthetic long instructions/u),
    rules: expect.stringMatching(/delete.*propose_continuity_commit/u),
    members: [
      expect.objectContaining({ id: "chapter_writer", mcp: true }),
      expect.objectContaining({ id: "draft_reviewer", mcp: true })
    ]
  });
  expect(resolveTeam).toHaveBeenCalledWith("long", id, longWorkspace.bookId);
  expect(prepare.payload.instructions).toContain("Review only on request.");
  expect(prepare.payload.rules).not.toContain("Review only on request.");
  expect(JSON.stringify(prepare.payload.members)).not.toContain(
    "Review only on request."
  );
  assert(prepare.payload.workType === "long");
  expect(prepare.payload.rules).toContain(
    "Draft reviewer: mainly reads and advises"
  );
  expect(prompt.payload).toMatchObject({
    externalAgent: selection,
    externalAgentRuntime: longMapping,
    longAgentProfile: { systemPrompt },
    workspaceContext: { longWorkspace, materialCatalog: { scope } }
  });
  for (const field of [
    "subagentDefinitions",
    "subagentRuntimeConfigs",
    "runtimeConfig",
    "webSearch"
  ]) {
    expect(prompt.payload).not.toHaveProperty(field);
  }
  expect(ctx.activeRuns.get(runId)).toMatchObject({
    resourceId: longWorkspace.bookId,
    materialScope: scope
  });
});

it("keeps the default off and rejects both send entry points before any local or network activity", async () => {
  const { setup, request, fetch, discover } = setupFixture();
  const ctx = {
    activeRuns: new Map(),
    supervisor: { requestCommand: request },
    antigravity: setup
  } as unknown as IpcCommandContext & { antigravity: AntigravitySetup };
  const verifyCommand = CommandEnvelopeSchema.parse(
    createEnvelope(
      "antigravity.runForVerification",
      {
        workId: workspace.id,
        message: "Synthetic prompt",
        externalAgent: selection
      },
      { id: "verify" }
    )
  );
  const options = commandContext(setup, request);
  await expect(
    handleSessionCommands(ctx, promptCommand("test_session"))
  ).resolves.toMatchObject({
    status: "rejected",
    error: { code: "antigravity.disabled" }
  });
  await expect(
    handleSessionCommands(ctx, promptCommand("test_long_session", "long"))
  ).resolves.toMatchObject({
    status: "rejected",
    error: { code: "antigravity.disabled" }
  });
  await expect(
    handleAntigravitySetupCommand(options, verifyCommand)
  ).resolves.toMatchObject({
    status: "rejected",
    error: { code: "antigravity.disabled" }
  });
  await expect(setup.catalog("auto")).resolves.toMatchObject({
    enabled: false,
    executable: { state: "unknown" },
    catalog: { autoAttempted: false, models: [] }
  });
  await expect(setup.detect()).rejects.toMatchObject({ reason: "disabled" });
  expect(options.runForVerification).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(discover).not.toHaveBeenCalled();
});

it("does not fetch a catalog to validate an unavailable model before sending", async () => {
  const { setup, request, catalog } = setupFixture();
  setup.setEnabled(true);
  const ctx = {
    activeRuns: new Map(),
    pendingUsageContexts: new Map(),
    supervisor: { requestCommand: request },
    antigravity: setup
  } as unknown as IpcCommandContext & { antigravity: AntigravitySetup };
  await expect(
    handleSessionCommands(ctx, promptCommand("test_session"))
  ).resolves.toMatchObject({
    status: "rejected",
    error: { code: "antigravity.model_unavailable" }
  });
  expect(catalog).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

it("reads without ACP, automatically attempts the first pull only once, and reuses the saved list after restart", async () => {
  const { setup, request, catalog, executable, events } = setupFixture();
  setup.setEnabled(true);
  await setup.detect();
  await expect(setup.catalog("read")).resolves.toMatchObject({
    catalog: { models: [], fetching: false, autoAttempted: false }
  });
  expect(request).not.toHaveBeenCalled();
  catalog.mockResolvedValueOnce({
    state: "failed",
    reason: "sign_in_required"
  });
  await expect(setup.catalog("auto")).resolves.toMatchObject({
    catalog: {
      models: [],
      autoAttempted: true,
      lastRefreshError: { reason: "sign_in_required" }
    }
  });
  await setup.catalog("auto");
  expect(catalog).toHaveBeenCalledOnce();
  await expect(
    readFile(join(root, "antigravity", "catalog.json"))
  ).rejects.toMatchObject({ code: "ENOENT" });
  await expect(setup.catalog("refresh")).resolves.toMatchObject({
    catalog: { models: [model], fetchedAt }
  });
  const cached = JSON.parse(
    await readFile(join(root, "antigravity", "catalog.json"), "utf8")
  );
  expect(cached).toEqual({
    fetchedAt,
    models: [model],
    executable: {
      version: executable.version,
      source: "local",
      fingerprint: executable.fingerprint
    }
  });
  expect(JSON.stringify(events)).not.toContain(executable.path);
  await expect(setup.legacyStatus(false)).resolves.toEqual({
    state: "ready",
    version: executable.version,
    models: [model]
  });

  const restarted = setupFixture();
  restarted.setup.setEnabled(true);
  await expect(restarted.setup.catalog("auto")).resolves.toMatchObject({
    catalog: { models: [model], fetchedAt, autoAttempted: false }
  });
  await expect(restarted.setup.setupState()).resolves.toMatchObject({
    account: { state: "signed_in", lastVerifiedAt: fetchedAt }
  });
  expect(restarted.request).not.toHaveBeenCalled();
  expect(restarted.fetch).not.toHaveBeenCalled();
});

it("shares concurrent refreshes and preserves the old list, original timestamp and disk on failure", async () => {
  const { setup, catalog, now } = setupFixture();
  setup.setEnabled(true);
  await setup.detect();
  await setup.catalog("auto");
  const file = join(root, "antigravity", "catalog.json");
  const before = await readFile(file, "utf8");
  now.mockReturnValue(Date.parse(fetchedAt) + 6000);
  let finish!: (value: unknown) => void;
  catalog.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  const first = setup.catalog("refresh");
  const second = setup.catalog("refresh");
  await vi.waitFor(() => expect(catalog).toHaveBeenCalledTimes(2));
  await expect(setup.catalog("read")).resolves.toMatchObject({
    catalog: { models: [model], fetchedAt, fetching: true }
  });
  finish({ state: "failed", reason: "network" });
  const results = await Promise.all([first, second]);
  expect(results[0]).toEqual(results[1]);
  expect(results[0]?.catalog).toEqual({
    models: [model],
    fetchedAt,
    fetching: false,
    autoAttempted: true,
    lastRefreshError: { reason: "network", at: "2026-11-29T08:00:06.000Z" }
  });
  expect(catalog).toHaveBeenCalledTimes(2);
  expect(await readFile(file, "utf8")).toBe(before);
});

it("updates only account.json during verification and login, then clears the relogin notice on explicit refresh", async () => {
  const child = fakeLoginProcess();
  const launch = vi.fn(() => child);
  const { setup, catalog, verify, now, events, request } = setupFixture({
    loginProcess: { launch, terminate: vi.fn() }
  });
  setup.setEnabled(true);
  await setup.detect();
  await setup.catalog("auto");
  const file = join(root, "antigravity", "catalog.json");
  const before = await readFile(file, "utf8");
  now.mockReturnValue(Date.parse(fetchedAt) + 1000);
  verify
    .mockResolvedValueOnce({ state: "failed", reason: "network" })
    .mockResolvedValueOnce({ state: "failed", reason: "timeout" })
    .mockResolvedValueOnce({ state: "failed", reason: "sign_in_required" })
    .mockResolvedValueOnce({
      state: "verified",
      models: [{ ...model, id: "discarded" }]
    });
  await expect(setup.verifyAccount()).resolves.toMatchObject({
    account: { state: "unreachable" }
  });
  await expect(setup.verifyAccount()).resolves.toMatchObject({
    account: { state: "unreachable" }
  });
  await expect(setup.verifyAccount()).resolves.toMatchObject({
    account: { state: "signed_out" }
  });
  const detected = await setup.detect();
  expect(detected.catalog.notice).toBeUndefined();
  expect(await readFile(file, "utf8")).toBe(before);

  const pending = setup.startLogin();
  await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
  await expect(setup.detect()).rejects.toMatchObject({ reason: "busy" });
  await expect(setup.catalog("refresh")).rejects.toMatchObject({
    reason: "busy"
  });
  child.stdout.write(`${googleLoginLink()}\n`);
  const started = await pending;
  const loginCode = "invalid-placeholder-only";
  const submit = CommandEnvelopeSchema.parse(
    createEnvelope(
      "antigravity.login.submit",
      { loginId: started.loginId, code: loginCode },
      { id: "login_submit" }
    )
  );
  const submitted = await handleAntigravitySetupCommand(
    commandContext(setup, request),
    submit
  );
  expect(submitted).toMatchObject({
    status: "accepted",
    payload: { login: { phase: "verifying" } }
  });
  child.emit("close", 0);
  await vi.waitFor(async () =>
    expect((await setup.setupState()).loginActive).toBe(false)
  );
  expect(await readFile(file, "utf8")).toBe(before);
  expect(catalog).toHaveBeenCalledOnce();
  expect(verify).toHaveBeenCalledTimes(4);
  expect(JSON.stringify({ events, submitted })).not.toContain(loginCode);
  const account = JSON.parse(
    await readFile(join(root, "antigravity", "account.json"), "utf8")
  );
  expect(account).toEqual({
    state: "signed_in",
    lastVerifiedAt: "2026-11-29T08:00:01.000Z",
    lastLoginAt: "2026-11-29T08:00:01.000Z"
  });
  await expect(setup.catalog("read")).resolves.toMatchObject({
    catalog: { notice: "relogin", models: [model], fetchedAt }
  });
  const restarted = setupFixture();
  await expect(restarted.setup.catalog("read")).resolves.toMatchObject({
    catalog: { notice: "relogin" }
  });
  expect((await setup.catalog("refresh")).catalog.notice).toBeUndefined();
});

it("marks program changes and runtime model rejection without replacing the catalog", async () => {
  const { setup, discover, executable } = setupFixture();
  setup.setEnabled(true);
  await setup.detect();
  await setup.catalog("auto");
  const file = join(root, "antigravity", "catalog.json");
  const before = await readFile(file, "utf8");
  discover.mockResolvedValue({
    ...executable,
    version: "1.5.21",
    fingerprint: "b".repeat(64)
  });
  await expect(setup.detect()).resolves.toMatchObject({
    catalog: { notice: "version_changed" }
  });
  setup.runFailed("antigravity.model_missing");
  await expect(setup.catalog("read")).resolves.toMatchObject({
    catalog: { notice: "model_missing", models: [model], fetchedAt }
  });
  expect(await readFile(file, "utf8")).toBe(before);
  expect((await setup.catalog("refresh")).catalog.notice).toBeUndefined();
});

it.each([
  {
    locale: "zh-CN",
    delegation: "派发时把需要的一次给全",
    withTools: "你可以用 DeepWrite 工具读取作品并提交提案",
    advisor: "以阅读和提建议为主，一般不直接改作品",
    withoutTools: "依据主智能体交给你的内容完成任务"
  },
  {
    locale: "en-US",
    delegation: "Give them everything they need up front",
    withTools: "You can use the DeepWrite tools to read the work",
    advisor: "mainly reading and advising",
    withoutTools: "Work from what the main agent gives you"
  }
] as const)(
  "writes localized team instructions and member files ($locale)",
  async ({ locale, delegation, withTools, advisor, withoutTools }) => {
    const profile = await store.resolve("short", "short");
    const snapshot = catalogFixture();
    const workId = snapshot.books[0]!.id;
    const catalog = new FolderCatalogStore({ userDataPath: root });
    await catalog.migrateSnapshot(snapshot);
    const request = vi.fn(async (_target: string, command: CommandEnvelope) => {
      assert(
        command.type === "core.antigravity_prepare_work" &&
          command.payload.workType === "short"
      );
      return {
        status: "accepted" as const,
        requestId: command.id,
        payload: await prepareAntigravityMapping(
          root,
          command.payload,
          catalog,
          {
            open: () => Promise.reject(new Error("Not a long work"))
          }
        )
      };
    });
    const member = {
      id: "member-1",
      name: "Synthetic Reviewer",
      description: "Review the draft",
      systemPrompt: "Check continuity",
      enabled: true,
      agentMode: "standard",
      modelMode: "inherit"
    } as const;
    const pure = {
      ...member,
      id: "member-2",
      name: "Synthetic Researcher",
      systemPrompt: "Collect facts",
      agentMode: "pure-bare"
    } as const;
    const reader = {
      ...member,
      id: "member-3",
      name: "Synthetic Reader",
      systemPrompt: "Suggest changes",
      agentMode: "pure-read"
    } as const;
    const { cwd } = await antigravity.prepareAntigravityWork(
      request,
      workId,
      profile,
      locale,
      [member, pure, reader]
    );
    const agentsDir = join(cwd, ".agent", "agents");
    const agents = await readdir(agentsDir);
    expect(agents).toHaveLength(3);
    const files = await Promise.all(
      agents.map((name) => readFile(join(agentsDir, name), "utf8"))
    );
    const memberFile = files.find((file) =>
      file.includes(member.systemPrompt)
    )!;
    const pureFile = files.find((file) => file.includes(pure.systemPrompt))!;
    const readerFile = files.find((file) =>
      file.includes(reader.systemPrompt)
    )!;
    // A reader has the same tools. Its instructions ask it to only advise.
    for (const [file, { systemPrompt }] of [
      [memberFile, member],
      [readerFile, reader]
    ] as const) {
      expect(file).toContain(
        "inheritMcp: true\ntools: [read_file, edit_file, write_file]\n"
      );
      expect(file).toContain(`---\n${systemPrompt}\n\n${withTools}`);
    }
    expect(readerFile).toContain(advisor);
    expect(memberFile).not.toContain(advisor);
    expect(pureFile).toContain("\ntools: []\n");
    expect(pureFile).toContain(`---\n${pure.systemPrompt}\n\n${withoutTools}`);
    for (const file of files)
      expect(file).not.toMatch(/mcp_deepwrite|run_command/u);

    const rules = await readRules(cwd);
    expect(rules).toContain("kind=draft_section");
    expect(rules).toContain("items");
    expect(rules).toContain("delete");
    expect(rules).toContain(delegation);
    expect(rules).toContain(`  - ${pure.name}: `);
    expect(rules).toMatch(/不新建成员|Do not create new members/u);
    expect(rules).not.toMatch(/按单智能体模式工作|Work as a single agent/u);
    await antigravity.prepareAntigravityWork(
      request,
      workId,
      profile,
      locale,
      []
    );
    await expect(readdir(agentsDir)).rejects.toMatchObject({ code: "ENOENT" });
    const single = await readRules(cwd);
    expect(single).not.toContain(delegation);
    expect(single).toMatch(/按单智能体模式工作|Work as a single agent/u);
  }
);

it("prepares and runs script works with the saved script profile and screenplay format rules", async () => {
  const { agents } = await store.list("script");
  const { id, welcomeShortcuts, readAccess } = agents[0]!;
  await store.save({
    workspaceType: "script",
    agents: [
      {
        id,
        systemPrompt: "自定义剧本主提示词",
        welcomeShortcuts,
        readAccess
      }
    ]
  });
  const scriptWorkspace = {
    ...workspace,
    id: "script-tool-test",
    activeAgentId: "script" as const
  };
  const scriptMapping = { ...mapping, workId: scriptWorkspace.id };
  const prepareCommand = CommandEnvelopeSchema.parse(
    createEnvelope(
      "antigravity.prepareWork",
      { workId: scriptWorkspace.id, workType: "script" },
      { id: "prepare_antigravity_script" }
    )
  );
  const { setup } = setupFixture();
  setup.setEnabled(true);
  await setup.catalog("refresh");
  vi.spyOn(antigravity, "resolveAntigravityProxy").mockResolvedValue(undefined);
  const prepareRequest = vi.fn(
    async (_target: string, command: CommandEnvelope) => ({
      status: "accepted" as const,
      requestId: command.id,
      payload: scriptMapping
    })
  );
  await expect(
    handleAntigravitySetupCommand(
      commandContext(setup, prepareRequest),
      prepareCommand
    )
  ).resolves.toEqual({
    status: "accepted",
    requestId: prepareCommand.id,
    payload: scriptMapping
  });
  expect(prepareRequest).toHaveBeenCalledExactlyOnceWith(
    "core",
    expect.objectContaining({
      type: "core.antigravity_prepare_work",
      payload: expect.objectContaining({
        workId: scriptWorkspace.id,
        workType: "script",
        instructions: expect.stringMatching(
          /^自定义剧本主提示词[\s\S]*剧本正文必须严格遵守以下格式/u
        ),
        rules: expect.stringMatching(/剧本作品文档[\s\S]*create[\s\S]*delete/u)
      })
    }),
    60_000
  );

  const sessionId = "antigravity_script_session";
  const runId = "antigravity_script_run";
  const requestCommand = vi.fn(
    async (
      _target: string,
      command: CommandEnvelope
    ): Promise<CommandResult> => {
      if (command.type === "core.antigravity_prepare_work") {
        return {
          status: "accepted",
          requestId: command.id,
          payload: scriptMapping
        };
      }
      assert(command.type === "agent.prompt");
      return {
        status: "accepted",
        requestId: command.id,
        payload: {
          sessionId,
          runId,
          runtime: {
            mode: "provider",
            provider: "antigravity",
            model: model.id
          },
          acceptedAt: "2026-11-28T00:00:00.000Z"
        }
      };
    }
  );
  const ctx = {
    activeRuns: new Map(),
    terminalRuns: new Set(),
    pendingUsageContexts: new Map(),
    supervisor: { requestCommand },
    requireWorkspaceAgentConfigStore: () => store,
    antigravity: setup,
    antigravityBridgeEntry: "/test/antigravity-bridge.js"
  } as unknown as IpcCommandContext & {
    antigravity: AntigravitySetup;
    antigravityBridgeEntry: string;
  };
  const prompt = CommandEnvelopeSchema.parse(
    createEnvelope(
      "session.prompt",
      {
        sessionId,
        message: "续写第一集开场",
        workspaceContext: { scriptWorkspace },
        externalAgent: selection
      },
      { id: "prompt_antigravity_script", context: { sessionId } }
    )
  );
  await expect(handleSessionCommands(ctx, prompt)).resolves.toMatchObject({
    status: "accepted"
  });
  expect(requestCommand).toHaveBeenCalledTimes(2);
  const [, corePrepare] = requestCommand.mock.calls[0]!;
  const [, agentPrompt] = requestCommand.mock.calls[1]!;
  assert(
    corePrepare.type === "core.antigravity_prepare_work" &&
      corePrepare.payload.workType === "script"
  );
  assert(agentPrompt.type === "agent.prompt");
  expect(agentPrompt.payload.scriptAgentProfile?.id).toBe("script");
  expect(agentPrompt.payload.externalAgentRuntime).toMatchObject(scriptMapping);
});

const syntheticDwPreset: DwPreset = {
  format: DW_PRESET_FORMAT,
  schemaVersion: DW_PRESET_SCHEMA_VERSION,
  id: "preset_keeper",
  name: "掌世者预设",
  description: "用于推演与写作的合成预设",
  version: 2,
  persona: {
    name: "掌世者",
    prompt: "你只忠于世界自身的逻辑与人物动机。",
    dialogue: [
      { speaker: "user", text: "你如何看待剧情反转？" },
      { speaker: "persona", text: "反转必须长在既定事实里。" }
    ]
  },
  groups: [
    {
      id: "style",
      name: "文风",
      variants: [
        { id: "cold", name: "冷峻", content: "多用短句与客观白描。" },
        { id: "warm", name: "温润", content: "注重感官细节与留白。" }
      ]
    }
  ],
  modes: [
    {
      id: "prose",
      name: "正文写作",
      selection: { style: "cold" },
      requiredInputs: ["rules", "characters"],
      instruction: "根据世界包与需求直接写出当前场景正文。"
    },
    {
      id: "outline",
      name: "剧情推演",
      selection: { style: "warm" },
      requiredInputs: ["state"],
      instruction: "给出下一阶段的推进脉络。"
    }
  ],
  samples: []
};

it.each([
  {
    locale: "zh-CN",
    dialogueHeading: "## 示范对话",
    boundary: "【DW 预设运行边界】",
    rosterFragment:
      "DW 预设·零工具（搭配「正文写作」；必填世界包：规则、人物）",
    delegationFragment: "委派 DW 预设成员（掌世者）时：",
    worldHeading: "### 规则"
  },
  {
    locale: "en-US",
    dialogueHeading: "## Example dialogue",
    boundary: "[DW Preset Runtime Boundary]",
    rosterFragment:
      'DW preset, no tools (mode "正文写作"; required world inputs: Rules, Characters)',
    delegationFragment:
      'When delegating to a DW preset member ("world keeper"):',
    worldHeading: "### Rules"
  }
] as const)(
  "compiles DW preset members into zero-tool pure subagents with delegation rules ($locale)",
  async ({
    locale,
    dialogueHeading,
    boundary,
    rosterFragment,
    delegationFragment,
    worldHeading
  }) => {
    const profile = await store.resolve("short", "short");
    const snapshot = catalogFixture();
    const workId = snapshot.books[0]!.id;
    const catalog = new FolderCatalogStore({ userDataPath: root });
    await catalog.migrateSnapshot(snapshot);
    const request = vi.fn(async (_target: string, command: CommandEnvelope) => {
      assert(
        command.type === "core.antigravity_prepare_work" &&
          command.payload.workType === "short"
      );
      return {
        status: "accepted" as const,
        requestId: command.id,
        payload: await prepareAntigravityMapping(
          root,
          command.payload,
          catalog,
          { open: () => Promise.reject(new Error("Not a long work")) }
        )
      };
    });
    const presetMember = createDwPresetSubagent({
      id: "member_preset",
      name: "掌世写作官",
      description: "基于世界包推演并交付场景正文",
      preset: syntheticDwPreset,
      defaultMode: "prose",
      enabledModes: ["prose"],
      variantOverrides: { style: "warm" },
      model: { modelMode: "inherit" }
    });
    const { cwd } = await antigravity.prepareAntigravityWork(
      request,
      workId,
      profile,
      locale,
      [presetMember]
    );
    const agentsDir = join(cwd, ".agent", "agents");
    const agents = await readdir(agentsDir);
    expect(agents).toHaveLength(1);
    const memberFile = await readFile(join(agentsDir, agents[0]!), "utf8");
    expect(memberFile).toContain("\ntools: []\n");
    expect(memberFile).not.toContain("inheritMcp");
    expect(memberFile).not.toContain("read_file");
    expect(memberFile).not.toContain("运行时使用预设编译出的提示词");
    expect(memberFile).not.toContain("素材、技能副本");
    expect(memberFile).toContain(syntheticDwPreset.persona.prompt);
    expect(memberFile).toContain(dialogueHeading);
    expect(memberFile).toContain("反转必须长在既定事实里。");
    expect(memberFile).toContain("注重感官细节与留白。");
    expect(memberFile).not.toContain("多用短句与客观白描。");
    expect(memberFile).toContain("根据世界包与需求直接写出当前场景正文。");
    expect(memberFile).toContain(boundary);
    expect(memberFile).toContain("<推演>");
    expect(memberFile).toContain("<交付>");

    const rules = await readRules(cwd);
    expect(rules).toContain(rosterFragment);
    expect(rules).toContain(delegationFragment);
    expect(rules).toContain("〈世界〉");
    expect(rules).toContain(worldHeading);
    expect(rules).toContain("〈需求〉");
  }
);

function presetPayload(
  options: {
    channel?: antigravity.ExternalAgentMappingChannel;
    locale?: "zh-CN" | "en-US";
    enabledModes?: string[];
    id?: string;
    name?: string;
    preset?: DwPreset;
    otherNames?: string[];
  } = {}
) {
  const member = createDwPresetSubagent({
    id: options.id ?? "member_preset",
    name: options.name ?? "掌世写作官",
    description: "基于世界包推演",
    preset: options.preset ?? syntheticDwPreset,
    defaultMode: "prose",
    ...(options.enabledModes ? { enabledModes: options.enabledModes } : {}),
    variantOverrides: {},
    model: {
      modelMode: "custom",
      modelOverrides: { antigravity: { channel: "antigravity", tier: "pro" } }
    }
  });
  const others = (options.otherNames ?? []).map((name, index) => ({
    id: `other_${index}`,
    name,
    description: "普通成员",
    systemPrompt: "普通成员提示词",
    enabled: true,
    agentMode: "standard" as const,
    modelMode: "inherit" as const
  }));
  return antigravity.buildExternalAgentMappingPayload(
    { workId: "book-1", workType: "long" },
    "Main prompt",
    options.locale ?? "zh-CN",
    [member, ...others],
    options.channel ?? "antigravity"
  );
}

it.each(["antigravity", "claude-code", "codex", "pi"] as const)(
  "gives every enabled DW preset mode its own %s subagent",
  (channel) => {
    const { rules, instructions, members } = presetPayload({ channel });
    expect(members.map(({ name }) => name)).toEqual([
      "掌世写作官",
      "掌世写作官·剧情推演"
    ]);
    expect(members.every(({ tools, mcp }) => tools === "none" && !mcp)).toBe(
      true
    );
    const mapped = mappedSubagents(members);
    expect(new Set(mapped.map(({ nativeName }) => nativeName)).size).toBe(2);

    const files = agentProjectFiles(
      channel,
      { rules, instructions },
      members.map((member, index) => ({
        ...member,
        nativeName: mapped[index]!.nativeName
      }))
    ).filter(({ path }) => path.includes("/agents/"));
    expect(files).toHaveLength(2);
    const [prose, outline] = files.map(({ content }) => content);
    expect(prose).toContain("根据世界包与需求直接写出当前场景正文。");
    expect(prose).toContain("多用短句与客观白描。");
    expect(prose).not.toContain("给出下一阶段的推进脉络。");
    expect(outline).toContain(mapped[1]!.nativeName);
    expect(outline).toContain("给出下一阶段的推进脉络。");
    expect(outline).toContain("注重感官细节与留白。");
    expect(outline).not.toContain("多用短句与客观白描。");
    expect(outline).toContain("剧情推演");

    expect(rules).toContain(
      "  - 掌世写作官: DW 预设·零工具（搭配「正文写作」；必填世界包：规则、人物）"
    );
    expect(rules).toContain(
      "    - 掌世写作官·剧情推演: 搭配「剧情推演」；必填世界包：世界状态"
    );
    expect(rules).toContain("搭配由派发的名字决定");
    if (channel === "antigravity")
      expect(members.map(({ modelTier }) => modelTier)).toEqual(["pro", "pro"]);
  }
);

it.each(["zh-CN", "en-US"] as const)(
  "asks Claude Code DW preset members only for the delivery (%s)",
  (locale) => {
    for (const channel of [
      "antigravity",
      "official-agent",
      "claude-code",
      "codex",
      "pi"
    ] as const) {
      const { rules, members } = presetPayload({ channel, locale });
      const expected = channel !== "claude-code";
      expect(members).toHaveLength(2);
      for (const text of [rules, ...members.map(({ prompt }) => prompt)]) {
        expect(text.includes("<推演>")).toBe(expected);
        expect(text).toContain("<交付>");
      }
    }
  }
);

it("keeps a DW preset member with one enabled mode as a single subagent", () => {
  const all = presetPayload();
  const one = presetPayload({ enabledModes: ["prose"] });
  expect(one.members).toEqual([all.members[0]]);
  expect(one.members[0]).toMatchObject({
    id: "member_preset",
    name: "掌世写作官",
    description: "基于世界包推演"
  });
  expect(one.rules).not.toContain("剧情推演");
  expect(one.rules).not.toContain("搭配由派发的名字决定");
});

it("tells the main agent to report a DW preset mode that is not enabled", () => {
  expect(presetPayload({ enabledModes: ["prose"] }).rules).toContain(
    "不要改用默认搭配代替"
  );
  const english = presetPayload({ locale: "en-US" }).rules;
  expect(english).toContain("Never fall back to the default mode");
  expect(english).toContain(
    '    - 掌世写作官·剧情推演: mode "剧情推演"; required world inputs: World state'
  );
});

it("keeps DW preset mode members unique and within the mapping limits", () => {
  const preset = structuredClone(syntheticDwPreset);
  const outline = preset.modes[1]!;
  preset.modes = [
    preset.modes[0]!,
    outline,
    { ...outline, id: "outline_b" },
    { ...outline, id: "o".repeat(64), name: "长".repeat(80) },
    { ...outline, id: `${"o".repeat(63)}x`, name: `${"长".repeat(79)}短` }
  ];
  const { members } = presetPayload({
    id: "m".repeat(120),
    name: "名".repeat(80),
    preset,
    otherNames: [`${"名".repeat(75)}·剧情推演`]
  });
  const mapped = mappedSubagents(members);
  for (const key of ["id", "name", "nativeName"] as const)
    expect(new Set(mapped.map((item) => item[key])).size).toBe(members.length);
  // Hosts look mapped members up by their original id.
  expect(mapped.map(({ id }) => id)).toEqual(members.map(({ id }) => id));
});

it("gates DW preset team members behind experimentalDwPreset when launching Antigravity", async () => {
  const { setup } = setupFixture();
  setup.setEnabled(true);
  await setup.catalog("refresh");
  vi.spyOn(antigravity, "resolveAntigravityProxy").mockResolvedValue(undefined);
  const presetMember = createDwPresetSubagent({
    id: "member_preset",
    name: "掌世写作官",
    description: "基于世界包推演并交付场景正文",
    preset: syntheticDwPreset,
    defaultMode: "prose",
    variantOverrides: {},
    model: { modelMode: "inherit" }
  });
  const normalMember = {
    id: "member_plain",
    name: "Plain Reviewer",
    description: "Checks continuity",
    systemPrompt: "Check continuity",
    enabled: true,
    agentMode: "standard" as const,
    modelMode: "inherit" as const
  };
  let experimentalDwPreset = false;
  const preparedMembers: Array<
    Array<{ id: string; tools: string | undefined }>
  > = [];
  const requestCommand = vi.fn(
    async (
      _target: string,
      command: CommandEnvelope
    ): Promise<CommandResult> => {
      if (command.type === "core.antigravity_prepare_work") {
        preparedMembers.push(
          command.payload.members.map(({ id, tools }) => ({ id, tools }))
        );
        return {
          status: "accepted",
          requestId: command.id,
          payload: mapping
        };
      }
      assert(command.type === "agent.prompt");
      return {
        status: "accepted",
        requestId: command.id,
        payload: {
          sessionId: command.payload.sessionId,
          runId: `run_${preparedMembers.length}`,
          runtime: {
            mode: "provider",
            provider: "antigravity",
            model: model.id
          },
          acceptedAt: "2026-11-28T00:00:00.000Z"
        }
      };
    }
  );
  const ctx = {
    activeRuns: new Map(),
    terminalRuns: new Set(),
    pendingUsageContexts: new Map(),
    supervisor: { requestCommand },
    requireWorkspaceAgentConfigStore: () => store,
    requireAgentTeamConfigStore: () => ({
      resolve: async () => ({
        members: [normalMember, presetMember],
        usage: [],
        parallelSubagents: false
      })
    }),
    requireGeneralSettingsStore: () => ({
      list: async () => ({ settings: { experimentalDwPreset } })
    }),
    antigravity: setup,
    antigravityBridgeEntry: "/test/antigravity-bridge.js"
  } as unknown as IpcCommandContext & {
    antigravity: AntigravitySetup;
    antigravityBridgeEntry: string;
  };
  const sendTeamPrompt = (sessionId: string) =>
    handleSessionCommands(
      ctx,
      CommandEnvelopeSchema.parse(
        createEnvelope(
          "session.prompt",
          {
            sessionId,
            message: "开始写作",
            agentTeamMode: "team",
            workspaceContext: { shortWorkspace: workspace },
            externalAgent: selection
          },
          { id: `prompt_${sessionId}`, context: { sessionId } }
        )
      )
    );

  await expect(sendTeamPrompt("ag_preset_off")).resolves.toMatchObject({
    status: "accepted"
  });
  // A second session cannot replace the first one's roster while it is running.
  await expect(sendTeamPrompt("ag_overlapping")).resolves.toMatchObject({
    status: "rejected",
    error: { code: "agent.work_busy" }
  });
  const run = ctx.activeRuns.get("run_1")!;
  releaseConversationRun(ctx.activeRuns, run.sessionId, run.promptRequestId!);
  ctx.activeRuns.delete("run_1");
  experimentalDwPreset = true;
  await expect(sendTeamPrompt("ag_preset_on")).resolves.toMatchObject({
    status: "accepted"
  });

  expect(preparedMembers).toEqual([
    [{ id: "member_plain", tools: "full" }],
    [
      { id: "member_plain", tools: "full" },
      { id: "member_preset", tools: "none" },
      { id: "member_preset.outline", tools: "none" }
    ]
  ]);
});

it("attaches presetManagement context, scope, and mapping rules for Antigravity runs when enabled", async () => {
  const { setup } = setupFixture();
  setup.setEnabled(true);
  await setup.catalog("refresh");
  vi.spyOn(antigravity, "resolveAntigravityProxy").mockResolvedValue(undefined);
  let preparedRules = "";
  let sentPayload: Record<string, unknown> | undefined;
  const requestCommand = vi.fn(
    async (
      _target: string,
      command: CommandEnvelope
    ): Promise<CommandResult> => {
      if (command.type === "catalog.queryMaterials") {
        return {
          status: "accepted",
          requestId: command.id,
          payload: { status: "ok", entries: [], total: 0, notices: [] }
        };
      }
      if (command.type === "core.antigravity_prepare_work") {
        preparedRules = command.payload.rules;
        return {
          status: "accepted",
          requestId: command.id,
          payload: { ...mapping, workId: longWorkspace.bookId }
        };
      }
      assert(command.type === "agent.prompt");
      sentPayload = command.payload as unknown as Record<string, unknown>;
      return {
        status: "accepted",
        requestId: command.id,
        payload: {
          sessionId: command.payload.sessionId,
          runId: "run_ag_preset_mgmt",
          runtime: {
            mode: "provider",
            provider: "antigravity",
            model: model.id
          },
          acceptedAt: "2026-12-25T00:00:00.000Z"
        }
      };
    }
  );
  const ctx = {
    activeRuns: new Map(),
    terminalRuns: new Set(),
    pendingUsageContexts: new Map(),
    supervisor: { requestCommand },
    requireWorkspaceAgentConfigStore: () => store,
    requireLongAgentConfigStore: () => new LongAgentConfigStore(root),
    requireAgentTeamConfigStore: () => ({
      resolve: async () => ({
        members: [],
        usage: [],
        parallelSubagents: false
      }),
      list: async () => ({
        builtinSubagents: {
          skill: { enabled: false, description: "技能" },
          material: { enabled: false, description: "素材" },
          team: { enabled: false, description: "团队" },
          preset: { enabled: true, description: "查看或局部修改 DW 预设" }
        }
      })
    }),
    requireGeneralSettingsStore: () => ({
      list: async () => ({ settings: { experimentalDwPreset: true } })
    }),
    antigravity: setup,
    antigravityBridgeEntry: "/test/antigravity-bridge.js"
  } as unknown as IpcCommandContext & {
    antigravity: AntigravitySetup;
    antigravityBridgeEntry: string;
  };

  await expect(
    handleSessionCommands(ctx, promptCommand("ag_preset_mgmt", "long"))
  ).resolves.toMatchObject({ status: "accepted" });

  expect(sentPayload?.presetManagement).toEqual({
    scope: { bookType: "long", bookId: longWorkspace.bookId },
    description: "查看或局部修改 DW 预设"
  });
  expect(ctx.activeRuns.get("run_ag_preset_mgmt")).toMatchObject({
    presetManagementScope: { bookType: "long", bookId: longWorkspace.bookId }
  });
  expect(preparedRules).toContain("propose_dw_preset_change");
  expect(preparedRules).toContain("agents_md");
  expect(preparedRules).toContain("作品说明");
});

it("handles antigravity.usage across disabled, missing, too_old, and concurrent ready queries", async () => {
  const usageCommand = CommandEnvelopeSchema.parse(
    createEnvelope("antigravity.usage", {}, { id: "cmd_usage" })
  );

  // Disabled rejects cleanly via IPC handler.
  const disabled = setupFixture();
  await expect(
    handleAntigravitySetupCommand(
      commandContext(disabled.setup, disabled.request),
      usageCommand
    )
  ).resolves.toMatchObject({
    status: "rejected",
    error: { code: "antigravity.disabled" }
  });

  // Missing executable -> not_installed
  const missing = setupFixture({
    discover: vi.fn(async () => ({ state: "missing" as const })),
    queryUsage: vi.fn()
  });
  missing.setup.setEnabled(true);
  await expect(missing.setup.usage()).resolves.toEqual({
    state: "failed",
    reason: "not_installed"
  });

  // Too old executable -> unsupported
  const tooOld = setupFixture({
    discover: vi.fn(async () => ({
      state: "too_old" as const,
      path: join(root, "old-agy"),
      fingerprint: "c".repeat(64),
      version: "1.4.0",
      supportsLogin: false,
      source: "local" as const
    })),
    queryUsage: vi.fn()
  });
  tooOld.setup.setEnabled(true);
  await expect(tooOld.setup.usage()).resolves.toEqual({
    state: "failed",
    reason: "unsupported"
  });

  // Ready executable -> queries once and deduplicates concurrent callers.
  let resolveUsage!: (value: {
    state: "ready";
    fetchedAt: string;
    groups: [];
  }) => void;
  const queryUsage = vi.fn(
    () =>
      new Promise<{ state: "ready"; fetchedAt: string; groups: [] }>(
        (resolve) => {
          resolveUsage = resolve;
        }
      )
  );
  const ready = setupFixture({
    queryUsage,
    resolveProxy: async () => "http://127.0.0.1:7890"
  });
  ready.setup.setEnabled(true);
  const first = handleAntigravitySetupCommand(
    commandContext(ready.setup, ready.request),
    usageCommand
  );
  const second = ready.setup.usage();
  await vi.waitFor(() => expect(queryUsage).toHaveBeenCalledOnce());
  expect(queryUsage).toHaveBeenCalledWith(
    ready.executable.path,
    "http://127.0.0.1:7890"
  );
  const payload = { state: "ready" as const, fetchedAt, groups: [] as [] };
  resolveUsage(payload);
  await expect(first).resolves.toEqual({
    status: "accepted",
    requestId: usageCommand.id,
    payload
  });
  await expect(second).resolves.toEqual(payload);
});

it("does not reuse or retry a pending quota request after re-verification", async () => {
  let resolveOld!: (result: AntigravityUsageResult) => void;
  const ready = { state: "ready" as const, fetchedAt, groups: [] };
  const queryUsage = vi
    .fn<() => Promise<AntigravityUsageResult>>()
    .mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOld = resolve;
      })
    )
    .mockResolvedValue(ready);
  const { setup } = setupFixture({ queryUsage });
  setup.setEnabled(true);
  await setup.verifyAccount();
  const old = setup.usage();
  await vi.waitFor(() => expect(queryUsage).toHaveBeenCalledOnce());
  await setup.verifyAccount();
  const fresh = setup.usage();
  await vi.waitFor(() => expect(queryUsage).toHaveBeenCalledTimes(2));
  resolveOld({ state: "failed", reason: "sign_in_required" });
  await old;
  await expect(fresh).resolves.toEqual(ready);
  expect(queryUsage).toHaveBeenCalledTimes(2);
});

it("retries a transient usage sign-in failure once only for a signed-in account", async () => {
  const denied = {
    state: "failed" as const,
    reason: "sign_in_required" as const
  };
  const ready = { state: "ready" as const, fetchedAt, groups: [] };
  const queryUsage = vi
    .fn<() => Promise<AntigravityUsageResult>>()
    .mockResolvedValueOnce(denied)
    .mockResolvedValueOnce(denied)
    .mockResolvedValueOnce(ready)
    .mockResolvedValue(denied);
  const { setup } = setupFixture({ queryUsage });
  setup.setEnabled(true);
  await expect(setup.usage()).resolves.toEqual(denied);
  expect(queryUsage).toHaveBeenCalledOnce();
  await setup.verifyAccount();
  await expect(Promise.all([setup.usage(), setup.usage()])).resolves.toEqual([
    ready,
    ready
  ]);
  expect(queryUsage).toHaveBeenCalledTimes(3);
  await expect(setup.usage()).resolves.toEqual(denied);
  expect(queryUsage).toHaveBeenCalledTimes(5);
  const offline = { state: "failed" as const, reason: "network" as const };
  queryUsage.mockResolvedValueOnce(offline);
  await expect(setup.usage()).resolves.toEqual(offline);
  expect(queryUsage).toHaveBeenCalledTimes(6);
  expect((await setup.setupState()).account.state).toBe("signed_in");
});

it("toggles system proxy resolution across catalog, account verification, usage, login, and ACP runs", async () => {
  const resolveProxy = vi.fn(async () => "http://127.0.0.1:7890");
  const queryUsage = vi.fn(async () => ({
    state: "ready" as const,
    fetchedAt,
    groups: [] as []
  }));
  const child = fakeLoginProcess();
  const launchLogin = vi.fn(() => child);
  const { setup, request } = setupFixture({
    resolveProxy,
    queryUsage,
    loginProcess: { launch: launchLogin, terminate: vi.fn() }
  });
  expect(setup.useSystemProxy).toBe(true);
  setup.setEnabled(true);

  // Enabled: catalog, verifyAccount, usage, login, and ACP run all receive resolved proxy + useSystemProxy: true.
  await setup.catalog("refresh");
  await setup.verifyAccount();
  await setup.usage();
  const loginPromise = setup.startLogin();
  await vi.waitFor(() => expect(launchLogin).toHaveBeenCalledOnce());
  child.stderr.write(`${googleLoginLink()}\n`);
  const started = await loginPromise;
  setup.cancelLogin(started.loginId);

  const catalogCommand = request.mock.calls.find(
    ([, command]) => command.type === "agent.antigravity_catalog"
  )?.[1];
  const verifyCommand = request.mock.calls.find(
    ([, command]) => command.type === "agent.antigravity_verify_account"
  )?.[1];
  assert(catalogCommand?.type === "agent.antigravity_catalog");
  assert(verifyCommand?.type === "agent.antigravity_verify_account");
  expect(catalogCommand.payload).toMatchObject({
    proxyUrl: "http://127.0.0.1:7890",
    useSystemProxy: true
  });
  expect(verifyCommand.payload).toMatchObject({
    proxyUrl: "http://127.0.0.1:7890",
    useSystemProxy: true
  });
  expect(queryUsage).toHaveBeenLastCalledWith(
    expect.any(String),
    "http://127.0.0.1:7890"
  );
  expect(launchLogin).toHaveBeenLastCalledWith(
    expect.objectContaining({
      proxyUrl: "http://127.0.0.1:7890",
      useSystemProxy: true
    })
  );

  // Disabled: resolveProxy is not called and all entry points pass useSystemProxy: false without proxyUrl.
  setup.setUseSystemProxy(false);
  expect(setup.useSystemProxy).toBe(false);
  resolveProxy.mockClear();
  request.mockClear();
  queryUsage.mockClear();
  launchLogin.mockClear();

  await setup.catalog("refresh");
  await setup.verifyAccount();
  await setup.usage();
  const child2 = fakeLoginProcess();
  launchLogin.mockReturnValueOnce(child2);
  const loginPromise2 = setup.startLogin();
  await vi.waitFor(() => expect(launchLogin).toHaveBeenCalledOnce());
  child2.stderr.write(`${googleLoginLink()}\n`);
  const started2 = await loginPromise2;
  setup.cancelLogin(started2.loginId);

  expect(resolveProxy).not.toHaveBeenCalled();
  const catalogOff = request.mock.calls.find(
    ([, command]) => command.type === "agent.antigravity_catalog"
  )?.[1];
  const verifyOff = request.mock.calls.find(
    ([, command]) => command.type === "agent.antigravity_verify_account"
  )?.[1];
  assert(catalogOff?.type === "agent.antigravity_catalog");
  assert(verifyOff?.type === "agent.antigravity_verify_account");
  expect(catalogOff.payload.useSystemProxy).toBe(false);
  expect(catalogOff.payload.proxyUrl).toBeUndefined();
  expect(verifyOff.payload.useSystemProxy).toBe(false);
  expect(verifyOff.payload.proxyUrl).toBeUndefined();
  expect(queryUsage).toHaveBeenLastCalledWith(expect.any(String), undefined);
  expect(launchLogin).toHaveBeenLastCalledWith(
    expect.objectContaining({ useSystemProxy: false })
  );
  expect(
    (launchLogin.mock.calls[0] as unknown as [{ proxyUrl?: string }])[0]
      ?.proxyUrl
  ).toBeUndefined();

  // ACP run via handleSessionCommands reflects useSystemProxy toggle.
  const requestCommand = vi.fn(
    async (
      _target: string,
      command: CommandEnvelope
    ): Promise<CommandResult> => {
      if (command.type === "core.antigravity_prepare_work") {
        return { status: "accepted", requestId: command.id, payload: mapping };
      }
      assert(command.type === "agent.prompt");
      return {
        status: "accepted",
        requestId: command.id,
        payload: {
          sessionId: "proxy_session",
          runId: "proxy_run",
          runtime: {
            mode: "provider",
            provider: "antigravity",
            model: model.id
          },
          acceptedAt: fetchedAt
        }
      };
    }
  );
  const ctx = {
    activeRuns: new Map(),
    terminalRuns: new Set(),
    pendingUsageContexts: new Map(),
    supervisor: { requestCommand },
    requireWorkspaceAgentConfigStore: () => store,
    requireGeneralSettingsStore: () => ({
      list: async () => ({
        persisted: true,
        settings: { experimentalDwPreset: false }
      })
    }),
    antigravity: setup,
    antigravityBridgeEntry: "/synthetic/bridge.js"
  } as unknown as IpcCommandContext & { antigravity: AntigravitySetup };

  const runPrompt = (id: string) =>
    handleSessionCommands(
      ctx,
      CommandEnvelopeSchema.parse(
        createEnvelope(
          "session.prompt",
          {
            sessionId: "proxy_session",
            message: "Ping",
            externalAgent: selection,
            workspaceContext: { shortWorkspace: workspace }
          },
          { id, context: { sessionId: "proxy_session" } }
        )
      )
    );

  await runPrompt("prompt_proxy_off");
  const promptOff = requestCommand.mock.calls.find(
    ([, command]) => command.type === "agent.prompt"
  )?.[1];
  assert(promptOff?.type === "agent.prompt");
  expect(promptOff.payload.externalAgentRuntime).toMatchObject({
    provider: "antigravity",
    useSystemProxy: false
  });
  expect(
    promptOff.payload.externalAgentRuntime?.provider === "antigravity"
      ? promptOff.payload.externalAgentRuntime.proxyUrl
      : undefined
  ).toBeUndefined();
  expect(resolveProxy).not.toHaveBeenCalled();

  ctx.activeRuns.delete("proxy_run");
  releaseConversationRun(ctx.activeRuns, "proxy_session", promptOff.id);
  requestCommand.mockClear();
  setup.setUseSystemProxy(true);
  await runPrompt("prompt_proxy_on");
  const promptOn = requestCommand.mock.calls.find(
    ([, command]) => command.type === "agent.prompt"
  )?.[1];
  assert(promptOn?.type === "agent.prompt");
  expect(promptOn.payload.externalAgentRuntime).toMatchObject({
    provider: "antigravity",
    useSystemProxy: true,
    proxyUrl: "http://127.0.0.1:7890"
  });
  expect(resolveProxy).toHaveBeenCalledOnce();
});

it("persists, refreshes, clears, and safely backfills the Google account email without exposing it outside signed_in snapshots", async () => {
  const child = fakeLoginProcess();
  const launch = vi.fn(() => child);
  const { setup, verify, catalog, discover, executable, request, events } =
    setupFixture({
      loginProcess: { launch, terminate: vi.fn() }
    });
  setup.setEnabled(true);
  await setup.detect();

  // verifyAccount saves verified email and refreshes it when changed.
  verify.mockResolvedValueOnce({
    state: "verified",
    email: "first@example.com"
  });
  await expect(setup.verifyAccount()).resolves.toMatchObject({
    account: { state: "signed_in", email: "first@example.com" }
  });
  // While verifying, checking snapshot must not expose the previous email.
  const checkingEvent = events.find(
    (event) => event.account.state === "checking"
  );
  expect(checkingEvent).toBeDefined();
  expect(checkingEvent?.account.email).toBeUndefined();

  verify.mockResolvedValueOnce({
    state: "verified",
    email: "second@example.com"
  });
  await expect(setup.verifyAccount()).resolves.toMatchObject({
    account: { state: "signed_in", email: "second@example.com" }
  });

  // Unsupported executable state hides email in snapshot while keeping disk record intact.
  discover.mockResolvedValueOnce({ state: "missing" });
  await expect(setup.detect()).resolves.toMatchObject({
    account: { state: "unsupported" }
  });
  expect((await setup.setupState()).account.email).toBeUndefined();
  discover.mockResolvedValueOnce(executable);
  await expect(setup.detect()).resolves.toMatchObject({
    account: { state: "signed_in", email: "second@example.com" }
  });

  // Transient failure sets unreachable/unknown and preserves saved email on disk, without exposing it in snapshot.
  verify.mockResolvedValueOnce({ state: "failed", reason: "network" });
  const unreachableState = await setup.verifyAccount();
  expect(unreachableState.account.state).toBe("unreachable");
  expect(unreachableState.account.email).toBeUndefined();
  const accountAfterNetworkFail = JSON.parse(
    await readFile(join(root, "antigravity", "account.json"), "utf8")
  );
  expect(accountAfterNetworkFail.email).toBe("second@example.com");

  // sign_in_required clears email both on disk and in snapshots.
  verify.mockResolvedValueOnce({
    state: "failed",
    reason: "sign_in_required"
  });
  const signedOutState = await setup.verifyAccount();
  expect(signedOutState.account.state).toBe("signed_out");
  expect(signedOutState.account.email).toBeUndefined();
  const accountAfterSignOut = JSON.parse(
    await readFile(join(root, "antigravity", "account.json"), "utf8")
  );
  expect(accountAfterSignOut.email).toBeUndefined();

  // Completing login saves the newly verified email.
  verify.mockResolvedValueOnce({
    state: "verified",
    email: "relogin@example.com"
  });
  const loginPending = setup.startLogin();
  await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
  child.stdout.write(`${googleLoginLink("http://127.0.0.1:1567/")}\n`);
  await loginPending;
  child.emit("close", 0);
  await vi.waitFor(async () =>
    expect((await setup.setupState()).loginActive).toBe(false)
  );
  await expect(setup.setupState()).resolves.toMatchObject({
    account: { state: "signed_in", email: "relogin@example.com" }
  });

  // Catalog refresh updates email; runFailed(sign_in_required) clears it.
  catalog.mockResolvedValueOnce({
    state: "ready",
    models: [model],
    email: "catalog@example.com"
  });
  await expect(setup.catalog("refresh")).resolves.toMatchObject({
    account: { state: "signed_in", email: "catalog@example.com" }
  });
  setup.runFailed("antigravity.sign_in_required");
  await vi.waitFor(async () =>
    expect((await setup.setupState()).account.state).toBe("signed_out")
  );
  expect((await setup.setupState()).account.email).toBeUndefined();

  // load() backfills legacy signed_in account.json from ACP logs without network or disk writes.
  const accountFile = join(root, "antigravity", "account.json");
  const legacyJson = JSON.stringify({
    state: "signed_in",
    lastVerifiedAt: fetchedAt
  });
  await writeFile(accountFile, legacyJson);
  const logDir = join(root, "antigravity", "home", "antigravity-acp", "log");
  await mkdir(logDir, { recursive: true });
  await writeFile(
    join(logDir, "acp-server-legacy.log"),
    "INFO applyAuthResult: email=backfilled@example.com, authMethod=oauth\n"
  );
  request.mockClear();
  const restarted = setupFixture();
  await expect(restarted.setup.setupState()).resolves.toMatchObject({
    account: { state: "signed_in", email: "backfilled@example.com" }
  });
  expect(restarted.request).not.toHaveBeenCalled();
  expect(restarted.fetch).not.toHaveBeenCalled();
  expect(await readFile(accountFile, "utf8")).toBe(legacyJson);
});

it("defaults to the usable local CLI and ignores queued managed operations without network requests", async () => {
  const { setup, fetch, executable } = setupFixture();
  setup.setEnabled(true);
  const requests = await Promise.all([
    setup.download(),
    setup.checkUpdate(),
    setup.install()
  ]);
  for (const state of requests)
    expect(state).toMatchObject({
      executable: {
        state: "ready",
        source: "local",
        version: executable.version
      },
      install: { state: "idle" }
    });
  expect(fetch).not.toHaveBeenCalled();
  await setup.catalog("refresh");
  const run = await setup.beginRun(selection);
  expect(run.executable).toBe(executable.path);
  run.release();
});

it("updates the associated Antigravity CLI directly", async () => {
  const exec = vi.fn(async () => undefined);
  const { setup, executable } = setupFixture({ exec });
  setup.setEnabled(true);
  await setup.detect();
  await setup.updateLocal();
  expect(exec).toHaveBeenCalledWith(executable.path, ["update"]);
  expect((await setup.setupState()).executable.version).toBe(
    executable.version
  );
});

const managedOptions = { platform: "win32" as const, arch: "x64" };
const upgradeManifest = {
  version: "1.5.25",
  url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/test.exe",
  sha512: "a".repeat(128)
};

it("cancels a managed download when re-detection finds a usable local CLI", async () => {
  const cancelled = vi.fn();
  const fetch = vi.fn(async (url: string) =>
    url.endsWith(".json")
      ? Response.json(upgradeManifest)
      : new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array([1, 2, 3]));
            },
            cancel: cancelled
          })
        )
  );
  const { setup, discover, executable } = setupFixture({
    ...managedOptions,
    fetch
  });
  discover.mockResolvedValue({ state: "missing" });
  setup.setEnabled(true);
  await setup.detect();
  const pending = setup.download();
  const downloads = join(
    antigravityToolRoot(root, managedOptions),
    "downloads"
  );
  await vi.waitFor(async () => {
    const parts = (await readdir(downloads)).filter((file) =>
      file.endsWith(".part")
    );
    expect(parts).toHaveLength(1);
    expect(await readFile(join(downloads, parts[0]!))).toHaveLength(3);
  });
  discover.mockResolvedValue(executable);
  await expect(setup.detect()).resolves.toMatchObject({
    executable: { state: "ready", source: "local" },
    install: { state: "idle" }
  });
  await pending;
  expect(cancelled).toHaveBeenCalledOnce();
  expect(await readdir(downloads)).toEqual([]);
  expect((await setup.setupState()).install).toEqual({ state: "idle" });
});

it("does not restore a pending managed installation as active when local CLI is available", async () => {
  const downloads = join(
    antigravityToolRoot(root, managedOptions),
    "downloads"
  );
  await mkdir(downloads, { recursive: true });
  await writeFile(join(downloads, "1.5.25.exe"), "cached");
  await writeFile(
    join(downloads, "1.5.25.json"),
    JSON.stringify({
      ...upgradeManifest,
      file: "1.5.25.exe",
      bytes: 6
    })
  );
  for (let restart = 0; restart < 2; restart += 1) {
    const { setup, fetch } = setupFixture(managedOptions);
    setup.setEnabled(true);
    await expect(setup.detect()).resolves.toMatchObject({
      executable: { state: "ready", source: "local" },
      install: { state: "idle" }
    });
    await setup.install();
    expect(fetch).not.toHaveBeenCalled();
    expect((await setup.setupState()).install).toEqual({ state: "idle" });
  }
  expect(await readdir(downloads)).toHaveLength(2);
});

it("ignores a late update check result after detecting the local CLI", async () => {
  let complete!: (response: Response) => void;
  const fetch = vi.fn(
    (_url: string, _init: RequestInit) =>
      new Promise<Response>((resolve) => {
        complete = resolve;
      })
  );
  const { setup, discover, executable } = setupFixture({
    ...managedOptions,
    fetch
  });
  discover.mockResolvedValue({ state: "missing" });
  setup.setEnabled(true);
  await setup.detect();
  const checking = setup.checkUpdate();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  discover.mockResolvedValue(executable);
  await setup.detect();
  expect(fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true);
  complete(Response.json(upgradeManifest));
  await checking;
  expect((await setup.setupState()).install).toEqual({ state: "idle" });
});

it("compiles antigravity tier overrides only for the antigravity channel and never reads base slots", () => {
  const members = [
    {
      id: "base-only",
      name: "基础专属",
      description: "只配基础模型",
      systemPrompt: "只按基础模型写。",
      enabled: true,
      agentMode: "standard" as const,
      modelMode: "custom" as const,
      modelId: "deepseek-chat",
      thinkingLevel: "high" as const,
      modelOverrides: {
        base: {
          channel: "base" as const,
          modelId: "deepseek-chat",
          thinkingLevel: "high" as const
        }
      }
    },
    {
      id: "ag-pro",
      name: "反重力高阶",
      description: "复杂推演",
      systemPrompt: "深度推演。",
      enabled: true,
      agentMode: "pure-read" as const,
      modelMode: "custom" as const,
      modelOverrides: {
        antigravity: {
          channel: "antigravity" as const,
          tier: "pro" as const
        }
      }
    }
  ];

  const agPayload = antigravity.buildExternalAgentMappingPayload(
    { workId: "book-1", workType: "short" },
    "Main prompt",
    "zh-CN",
    members,
    "antigravity"
  );
  expect(agPayload.members).toEqual([
    expect.objectContaining({ id: "base-only" }),
    expect.objectContaining({ id: "ag-pro", modelTier: "pro" })
  ]);
  expect(agPayload.members[0]?.modelTier).toBeUndefined();
  expect(agPayload.rules).toContain("Model 参数留空");
  expect(agPayload.instructions).toContain("你是本轮主智能体");
  expect(agPayload.instructions).toContain("graph_propose_network");
  expect(agPayload.instructions).toContain("graph_propose_map");
  expect(agPayload.rules).toContain(
    "仅在作者要求参考改稿习惯、沉淀改稿经验或执行 /基于修改记录精修正文 时"
  );
  expect(agPayload.rules).toContain("propose_distilled_experience");

  const cloudPayload = antigravity.buildExternalAgentMappingPayload(
    { workId: "book-1", workType: "short" },
    "Main prompt",
    "en-US",
    members,
    "official-agent"
  );
  expect(cloudPayload.members[0]?.modelTier).toBeUndefined();
  expect(cloudPayload.members[1]?.modelTier).toBeUndefined();
  expect(cloudPayload.instructions).toContain("graph_propose_network");
  expect(cloudPayload.instructions).toContain("graph_propose_map");
  expect(cloudPayload.rules).toContain(
    "runs /Refine Manuscript from Revision Records"
  );
  expect(cloudPayload.rules).toContain("never delegate it to a subagent");
});

it.each(["zh-CN", "en-US"] as const)(
  "gives every channel the same team rules and its own dispatch tool (%s)",
  (locale) => {
    const members = [
      {
        id: "writer-1",
        name: "掌世者·正文",
        description: "正文撰写",
        systemPrompt: "撰写正文。",
        enabled: true,
        agentMode: "standard" as const,
        modelMode: "inherit" as const
      }
    ];
    const tools = {
      antigravity: "invoke_subagent",
      "official-agent": "invoke_subagent",
      codex: "multi_agent_v1.spawn_agent",
      "claude-code": "subagent_type",
      pi: "tasks"
    } as const;
    const shared = Object.entries(tools).map(([channel, tool]) => {
      const { rules } = antigravity.buildExternalAgentMappingPayload(
        { workId: "book-1", workType: "long" },
        "Main prompt",
        locale,
        members,
        channel as keyof typeof tools
      );
      const team = rules.slice(rules.search(/- 下面是|- The members below/u));
      const [dispatch, ...rest] = team.split("\n");
      expect(dispatch).toContain(tool);
      for (const other of Object.values(tools))
        if (other !== tool) expect(dispatch).not.toContain(other);
      return rest.slice(0, 5).join("\n");
    });
    expect(new Set(shared).size).toBe(1);
    expect(shared[0]).toMatch(/不新建成员|Do not create new members/u);
    expect(shared[0]).toContain("掌世者·正文");
  }
);

it("isolates credentials, catalogs and native sessions, restores the selection and removes only inactive profiles", async () => {
  const { setup, verify, catalog, events, request } = setupFixture();
  setup.setEnabled(true);
  await setup.catalog("refresh");
  const base = join(root, "antigravity");
  const systemCatalog = await readFile(join(base, "catalog.json"), "utf8");
  verify.mockResolvedValueOnce({ state: "verified", email: "one@example.com" });
  const imported = await setup.importAccount("1//test-first");
  const first = imported.accounts!.activeId;
  const dir = join(base, "accounts", first);
  expect(imported.catalog.models).toEqual([]);
  expect(imported.accounts?.profiles).toHaveLength(2);
  expect(imported.account.email).toBe("one@example.com");
  const token = join(dir, "home", "antigravity-acp", "antigravity-oauth-token");
  expect(JSON.parse(await readFile(token, "utf8"))).toMatchObject({
    auth_method: "consumer",
    token: { refresh_token: "1//test-first" }
  });
  const one = { ...model, id: "first-model" };
  catalog.mockResolvedValueOnce({ state: "ready", models: [one] });
  await setup.catalog("auto");
  const run = await setup.beginRun({ ...selection, model: one.id });
  expect(await run.prepareAccount()).toMatchObject({
    home: join(dir, "home"),
    isolated: true,
    sessionsFile: join(dir, "sessions.json")
  });
  await expect(setup.switchAccount("system")).rejects.toMatchObject({
    reason: "busy"
  });
  run.release();
  await expect(setup.removeAccount(first)).rejects.toThrow();
  await expect(setup.removeAccount("system")).rejects.toThrow();
  await expect(setup.switchAccount("../../escape")).rejects.toThrow();
  verify.mockResolvedValueOnce({ state: "verified", email: "two@example.com" });
  const second = await setup.importAccount("1//test-second");
  expect(second.accounts?.activeId).not.toBe(first);
  expect(second.catalog.models).toHaveLength(0);
  await expect(
    setup.validateSelection({ ...selection, model: one.id })
  ).rejects.toMatchObject({ reason: "model_unavailable" });
  expect(await setup.switchAccount(first)).toMatchObject({
    account: { email: "one@example.com" },
    catalog: { models: [one] }
  });
  const restarted = setupFixture().setup;
  restarted.setEnabled(true);
  expect(await restarted.setupState()).toMatchObject({
    accounts: { activeId: first },
    catalog: { models: [one] }
  });
  expect(await restarted.switchAccount("system")).toMatchObject({
    catalog: { models: [model] }
  });
  expect(await readFile(join(base, "catalog.json"), "utf8")).toBe(
    systemCatalog
  );
  const removed = await restarted.removeAccount(first);
  expect(removed.accounts?.profiles).toHaveLength(2);
  await expect(readFile(token)).rejects.toMatchObject({ code: "ENOENT" });
  expect(
    JSON.stringify({ events, commands: request.mock.calls })
  ).not.toContain("1//test-");
  expect(await readFile(join(base, "accounts.json"), "utf8")).not.toContain(
    "1//test-"
  );
});

it("rejects concurrent changes, cleans rejected imports and renews the same email without duplicating accounts", async () => {
  const { setup, verify } = setupFixture();
  setup.setEnabled(true);
  const verified = { state: "verified", email: "demo@example.com" };
  verify.mockResolvedValueOnce(verified);
  const original = await setup.importAccount("first-demo");
  const id = original.accounts!.activeId;
  let release!: () => void;
  verify.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () =>
          resolve({ state: "failed", reason: "sign_in_required" });
      })
  );
  const pending = setup.importAccount("bad-demo");
  await vi.waitFor(() => expect(release).toBeDefined());
  await expect(setup.switchAccount("system")).rejects.toMatchObject({
    reason: "busy"
  });
  await expect(setup.catalog("refresh")).rejects.toMatchObject({
    reason: "busy"
  });
  release();
  await expect(pending).rejects.toMatchObject({ reason: "invalid_token" });
  expect(await setup.setupState()).toMatchObject({
    accounts: { activeId: id },
    account: { email: verified.email }
  });
  expect(await readdir(join(root, "antigravity", "pending-accounts"))).toEqual(
    []
  );
  verify.mockResolvedValueOnce(verified);
  const renewed = await setup.importAccount("new-demo");
  expect(renewed.accounts?.activeId).toBe(id);
  expect(renewed.accounts?.profiles).toHaveLength(2);
  expect(
    await readFile(
      join(
        root,
        "antigravity",
        "accounts",
        id,
        "home",
        "antigravity-acp",
        "antigravity-oauth-token"
      ),
      "utf8"
    )
  ).toContain("new-demo");
});

it("does not fall back to the system keychain for a managed account on an older CLI", async () => {
  const { setup, verify, executable } = setupFixture();
  setup.setEnabled(true);
  verify.mockResolvedValueOnce({
    state: "verified",
    email: "demo@example.com"
  });
  await setup.importAccount("demo");
  await setup.catalog("refresh");
  executable.version = "1.5.7";
  await setup.detect();
  await expect(setup.beginRun(selection)).rejects.toMatchObject({
    reason: "isolation_unsupported"
  });
  await expect(setup.importAccount("other")).rejects.toMatchObject({
    reason: "isolation_unsupported"
  });
  await expect(setup.usage()).resolves.toEqual({
    state: "failed",
    reason: "unsupported"
  });
  expect((await setup.switchAccount("system")).accounts?.activeId).toBe(
    "system"
  );
});

it("pins the selected account through the full session prompt IPC boundary", async () => {
  const { setup } = setupFixture();
  setup.setEnabled(true);
  const added = await setup.importAccount("synthetic-private");
  await setup.catalog("refresh");
  const directory = join(
    root,
    "antigravity",
    "accounts",
    added.accounts!.activeId
  );
  const requestCommand = vi.fn(
    async (
      _target: string,
      command: CommandEnvelope
    ): Promise<CommandResult> => {
      if (command.type === "core.antigravity_prepare_work")
        return { status: "accepted", requestId: command.id, payload: mapping };
      return {
        status: "rejected",
        requestId: command.id,
        error: { code: "test", message: "stop before model request" }
      };
    }
  );
  const ctx = {
    activeRuns: new Map(),
    terminalRuns: new Set(),
    pendingUsageContexts: new Map(),
    supervisor: { requestCommand },
    requireWorkspaceAgentConfigStore: () => store,
    antigravity: setup,
    antigravityBridgeEntry: "/test/antigravity-bridge.js"
  } as unknown as IpcCommandContext;
  await handleSessionCommands(ctx, promptCommand("account_prompt"));
  const sent = requestCommand.mock.calls[1]![1];
  const parsed = CommandEnvelopeSchema.parse(sent);
  assert(parsed.type === "agent.prompt");
  expect(parsed.payload.externalAgentRuntime).toMatchObject({
    isolated: true,
    home: join(directory, "home"),
    sessionsFile: join(directory, "sessions.json"),
    cwd: mapping.cwd
  });
  expect(JSON.stringify(parsed)).not.toContain("synthetic-private");
});

it("returns immediately when catalog('auto') runs during detection without cache and pushes models via setupChanged", async () => {
  let resolveDiscover!: (value: AntigravityDetection) => void;
  const pendingDiscover = vi.fn(
    () =>
      new Promise<AntigravityDetection>((resolve) => {
        resolveDiscover = resolve;
      })
  );
  const { setup, executable, catalog, events } = setupFixture({
    discover: pendingDiscover
  });
  setup.setEnabled(true);
  await vi.waitFor(() => expect(pendingDiscover).toHaveBeenCalledOnce());

  const autoState = await setup.catalog("auto");
  expect(autoState.executable.state).toBe("checking");
  expect(autoState.catalog.models).toEqual([]);
  expect(catalog).not.toHaveBeenCalled();

  resolveDiscover(executable);
  await vi.waitFor(() =>
    expect(events.at(-1)?.catalog.models).toEqual([model])
  );
  expect(catalog).toHaveBeenCalledOnce();
  expect(
    JSON.parse(
      await readFile(join(root, "antigravity", "catalog.json"), "utf8")
    ).models
  ).toEqual([model]);
});

it("silently prefetches an uncached isolated account on switch without blocking login, verification, or reusing duplicate ACP calls", async () => {
  const child = fakeLoginProcess();
  const launch = vi.fn(() => child);
  const { setup, verify, catalog, events } = setupFixture({
    loginProcess: { launch, terminate: vi.fn() }
  });
  setup.setEnabled(true);
  await setup.detect();
  await setup.catalog("refresh");
  catalog.mockClear();

  verify.mockResolvedValueOnce({
    state: "verified",
    email: "alpha@example.com"
  });
  const alpha = await setup.importAccount("1//alpha-token");
  const alphaId = alpha.accounts!.activeId;
  verify.mockResolvedValueOnce({
    state: "verified",
    email: "beta@example.com"
  });
  const beta = await setup.importAccount("1//beta-token");
  const betaId = beta.accounts!.activeId;

  // Switching to an uncached isolated account returns immediately and silently prefetches in background.
  let resolveAlpha!: (value: unknown) => void;
  const alphaModel = { ...model, id: "alpha-model", name: "Alpha Model" };
  catalog.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveAlpha = resolve;
      })
  );
  const switchedAlpha = await setup.switchAccount(alphaId);
  expect(switchedAlpha.accounts?.activeId).toBe(alphaId);
  expect(switchedAlpha.catalog.models).toEqual([]);
  expect(switchedAlpha.catalog.fetching).toBe(false);
  await vi.waitFor(() => expect(catalog).toHaveBeenCalledOnce());

  // Concurrent catalog("auto") joins the in-flight prefetch instead of spawning a second ACP call.
  const autoJoined = setup.catalog("auto");
  expect(catalog).toHaveBeenCalledOnce();
  resolveAlpha({
    state: "ready",
    models: [alphaModel],
    email: "alpha@example.com"
  });
  await expect(autoJoined).resolves.toMatchObject({
    catalog: { models: [alphaModel], fetching: false }
  });
  expect(events.at(-1)?.catalog.models).toEqual([alphaModel]);
  expect(
    JSON.parse(
      await readFile(
        join(root, "antigravity", "accounts", alphaId, "catalog.json"),
        "utf8"
      )
    ).models
  ).toEqual([alphaModel]);

  // Switching to another uncached isolated account must NOT block verifyAccount or startLogin with busy.
  let resolveBeta!: (value: unknown) => void;
  const staleBetaModel = { ...model, id: "stale-beta", name: "Stale Beta" };
  catalog.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveBeta = resolve;
      })
  );
  await setup.switchAccount(betaId);
  await vi.waitFor(() => expect(catalog).toHaveBeenCalledTimes(2));

  verify.mockResolvedValueOnce({
    state: "verified",
    email: "beta-verified@example.com"
  });
  await expect(setup.verifyAccount()).resolves.toMatchObject({
    account: { state: "signed_in", email: "beta-verified@example.com" }
  });

  // Resolving the superseded prefetch must not overwrite disk or current account state.
  resolveBeta({
    state: "ready",
    models: [staleBetaModel],
    email: "stale@example.com"
  });
  await Promise.resolve();
  await Promise.resolve();
  expect((await setup.setupState()).catalog.models).toEqual([]);
  expect((await setup.setupState()).account.email).toBe(
    "beta-verified@example.com"
  );
  await expect(
    readFile(join(root, "antigravity", "accounts", betaId, "catalog.json"))
  ).rejects.toMatchObject({ code: "ENOENT" });

  // Also verify startLogin immediately after switching to an uncached account does not throw busy.
  await setup.switchAccount(alphaId);
  let resolveBeta2!: (value: unknown) => void;
  catalog.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveBeta2 = resolve;
      })
  );
  await setup.switchAccount(betaId);
  await vi.waitFor(() => expect(catalog).toHaveBeenCalledTimes(3));
  const loginPending = setup.startLogin(true);
  await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
  child.stdout.write(`${googleLoginLink()}\n`);
  const started = await loginPending;
  await setup.cancelLogin(started.loginId);
  resolveBeta2({ state: "failed", reason: "network" });
  await Promise.resolve();
  expect((await setup.setupState()).catalog.lastRefreshError).toBeUndefined();
});

it("releases idle processes before an account or program change", async () => {
  const { setup, request, verify } = setupFixture({ exec: vi.fn() });
  const released = () =>
    request.mock.calls.filter(
      ([, command]) => command.type === "agent.antigravity_release"
    ).length;
  setup.setEnabled(true);
  await setup.detect();
  expect(released()).toBe(0);

  verify.mockImplementationOnce(async () => {
    expect(released()).toBe(1);
    return { state: "verified", email: "alpha@example.com" };
  });
  await setup.importAccount("1//alpha-token");
  await setup.switchAccount("system");
  expect(released()).toBe(2);
  await setup.updateLocal();
  expect(released()).toBe(3);
  setup.setEnabled(false);
  expect(released()).toBe(4);
});

it("clears model_missing notice automatically when a subsequent Antigravity run succeeds", async () => {
  const { setup, events } = setupFixture();
  setup.setEnabled(true);
  await setup.detect();
  await setup.catalog("auto");

  setup.runFailed("antigravity.model_missing");
  await expect(setup.catalog("read")).resolves.toMatchObject({
    catalog: { notice: "model_missing", models: [model], fetchedAt }
  });

  events.length = 0;
  setup.runSucceeded();
  await expect(setup.catalog("read")).resolves.toMatchObject({
    catalog: { models: [model], fetchedAt }
  });
  expect((await setup.catalog("read")).catalog.notice).toBeUndefined();
  expect(events.at(-1)?.catalog.notice).toBeUndefined();
});

it.each(["network", "timeout"] as const)(
  "retries an uncached auto catalog pull automatically after a %s failure",
  async (reason) => {
    const { setup, catalog } = setupFixture();
    setup.setEnabled(true);
    await setup.detect();

    catalog.mockResolvedValueOnce({ state: "failed", reason });
    await expect(setup.catalog("auto")).resolves.toMatchObject({
      catalog: {
        models: [],
        autoAttempted: true,
        lastRefreshError: { reason }
      }
    });
    expect(catalog).toHaveBeenCalledTimes(1);

    // Once network recovers, a subsequent auto catalog call retries without needing manual refresh.
    await expect(setup.catalog("auto")).resolves.toMatchObject({
      catalog: {
        models: [model],
        fetchedAt
      }
    });
    expect((await setup.setupState()).catalog.lastRefreshError).toBeUndefined();
    expect(catalog).toHaveBeenCalledTimes(2);
  }
);

it("builds academic and mystery external mapping rules with hard constraints and blocks DW presets for academic", async () => {
  const academicPrompt = antigravity.appendExternalWorkHardConstraints(
    "academic",
    "Academic main prompt",
    "zh-CN",
    { citationStyle: "gbt7714" }
  );
  const academicPayload = antigravity.buildExternalAgentMappingPayload(
    { workId: "book-acad-1", workType: "academic" },
    academicPrompt,
    "zh-CN",
    undefined,
    "antigravity",
    {
      scope: { bookType: "academic", bookId: "book-acad-1" },
      description: "Should never appear for academic"
    }
  );
  expect(academicPayload.workType).toBe("academic");
  expect(academicPayload.instructions).toContain("GB/T 7714");
  expect(academicPayload.rules).toContain("[待补引用:");
  expect(academicPayload.rules).not.toContain("list_dw_presets");

  const mysteryPrompt = antigravity.appendExternalWorkHardConstraints(
    "mystery",
    "Mystery main prompt",
    "zh-CN",
    { narrativePerson: "second" }
  );
  const mysteryPayload = antigravity.buildExternalAgentMappingPayload(
    { workId: "mys_01", workType: "mystery" },
    mysteryPrompt,
    "zh-CN",
    undefined,
    "antigravity",
    {
      scope: { bookType: "mystery", bookId: "mys_01" },
      description: "Mystery preset management"
    }
  );
  expect(mysteryPayload.workType).toBe("mystery");
  expect(mysteryPayload.instructions).toContain("第二人称「你」");
  expect(mysteryPayload.rules).toContain("player_visible");
  expect(mysteryPayload.rules).toContain("board_spec");
  expect(mysteryPayload.rules).toContain("list_dw_presets");

  const teams = {
    list: async () => ({
      builtinSubagents: {
        preset: { enabled: true, description: "Manage presets" }
      }
    })
  } as never;
  const settings = {
    list: async () => ({ settings: { experimentalDwPreset: true } })
  } as never;
  expect(
    await preparePresetManagementRunContext(
      {
        academicWorkspace: { id: "book-acad-1" } as never
      },
      teams,
      settings
    )
  ).toBeUndefined();
  expect(
    await preparePresetManagementRunContext(
      {
        mysteryWorkspace: { bookId: "mys_01" } as never
      },
      teams,
      settings
    )
  ).toMatchObject({
    scope: { bookType: "mystery", bookId: "mys_01" }
  });
});
