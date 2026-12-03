import {
  CommandEnvelopeSchema,
  createDwPresetSubagent,
  createEnvelope,
  DW_PRESET_FORMAT,
  DW_PRESET_SCHEMA_VERSION,
  type AntigravitySetupState,
  type CommandEnvelope,
  type CommandResult,
  type DwPreset
} from "@deepwrite/contracts";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";
import { shortWorkspace } from "../../../../packages/pi-runtime-adapter/src/short-agent-tools.test-support";
import { workspace as longWorkspaceFixture } from "../../../../packages/pi-runtime-adapter/src/long-agent-tools.test-support";
import { prepareAntigravityMapping } from "../utilities/antigravity-mapping";
import {
  catalogFixture,
  FolderCatalogStore
} from "../utilities/folder-catalog-store.test-support";
import * as antigravity from "./antigravity";
import {
  fakeLoginProcess,
  googleLoginLink
} from "./antigravity-login.test-support";
import { AntigravitySetup } from "./antigravity-setup";
import { handleAntigravitySetupCommand } from "./ipc/antigravity-commands";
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
  const discover = vi.fn(async () => executable);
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
      "materials/",
      ".agents/skills/",
      writeback,
      "deepwrite MCP",
      "AGENTS.md",
      ".agents/rules",
      ".agents/agents",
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
  const resolveTeam = vi.fn(async () => [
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
  ]);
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
    rules: expect.stringContaining("propose_continuity_commit"),
    members: [
      expect.objectContaining({ id: "chapter_writer", mcp: true }),
      expect.objectContaining({ id: "draft_reviewer", mcp: false })
    ]
  });
  expect(resolveTeam).toHaveBeenCalledWith("long", id, longWorkspace.bookId);
  assert(prepare.payload.workType === "long");
  expect(prepare.payload.rules).toContain(
    "Draft reviewer: no DeepWrite tools; returns results only"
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
    delegation: "委派时把所需正文或设定附在委派说明里",
    withTools:
      "你可以用 DeepWrite 工具读取作品并提交提案：用 call_mcp_tool 调用，ServerName 填 deepwrite_work，ToolName 填规则里列出的工具名（如 read、edit）。也可以读写映射目录里的素材、技能副本。不运行命令。完成后把结果和已提交的提案交回主智能体。",
    withoutTools:
      "你不能访问作品文档；所需正文或设定由主智能体在委派时附上。你只能读取映射目录里的素材、技能副本，只依据委派内容工作，把结果交回主智能体。"
  },
  {
    locale: "en-US",
    delegation:
      "include the needed manuscript or story notes in the delegation prompt",
    withTools:
      "You can use the DeepWrite tools to read the work and submit proposals: call them through call_mcp_tool with ServerName deepwrite_work and the tool name from the rules (such as read or edit) as ToolName. You may also read and write material and skill copies in the mapped directory. Do not run commands. When done, return your results and the proposals you submitted to the main agent.",
    withoutTools:
      "You cannot access work documents; the main agent will include the needed manuscript or story notes when delegating. You may only read material and skill copies in the mapped directory. Work from the delegation and return your results to the main agent."
  }
] as const)(
  "writes localized team instructions and member files ($locale)",
  async ({ locale, delegation, withTools, withoutTools }) => {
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
    const { cwd } = await antigravity.prepareAntigravityWork(
      request,
      workId,
      profile,
      locale,
      [member, pure]
    );
    const agentsDir = join(cwd, ".agents", "agents");
    const agents = await readdir(agentsDir);
    expect(agents).toHaveLength(2);
    const files = await Promise.all(
      agents.map((name) => readFile(join(agentsDir, name), "utf8"))
    );
    const memberFile = files.find((file) =>
      file.includes(member.systemPrompt)
    )!;
    const pureFile = files.find((file) => file.includes(pure.systemPrompt))!;
    expect(memberFile).toContain(
      "inheritMcp: true\ntools: [read_file, edit_file, write_file]\n"
    );
    expect(memberFile).toContain(
      `---\n${member.systemPrompt}\n\n${withTools}\n`
    );
    expect(pureFile).toContain("\ntools: [read_file]\n");
    expect(pureFile).not.toContain("inheritMcp");
    expect(pureFile).toContain(
      `---\n${pure.systemPrompt}\n\n${withoutTools}\n`
    );
    for (const file of files)
      expect(file).not.toMatch(/mcp_deepwrite|run_command/u);

    const readInstructions = () =>
      Promise.all([
        readFile(join(cwd, "AGENTS.md"), "utf8"),
        readFile(join(cwd, ".agents", "rules", "deepwrite.md"), "utf8")
      ]);
    const [instructions, rules] = await readInstructions();
    expect(instructions).toContain(delegation);
    expect(rules).toContain(delegation);
    expect(rules).toContain(`  - ${pure.name}: `);
    expect(rules).toMatch(/不定义新的子智能体|do not define new subagents/u);
    expect(rules).not.toMatch(/按单智能体模式工作|Work as a single agent/u);
    await antigravity.prepareAntigravityWork(
      request,
      workId,
      profile,
      locale,
      []
    );
    expect(await readdir(agentsDir)).toEqual([]);
    expect(
      (await readInstructions()).every(
        (file) =>
          !file.includes(delegation) &&
          /按单智能体模式工作|Work as a single agent/u.test(file)
      )
    ).toBe(true);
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
        rules: expect.stringContaining("剧本作品文档")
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
    const agentsDir = join(cwd, ".agents", "agents");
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

    const instructions = await readFile(join(cwd, "AGENTS.md"), "utf8");
    const rules = await readFile(
      join(cwd, ".agents", "rules", "deepwrite.md"),
      "utf8"
    );
    for (const file of [instructions, rules]) {
      expect(file).toContain(rosterFragment);
      expect(file).toContain(delegationFragment);
      expect(file).toContain("〈世界〉");
      expect(file).toContain(worldHeading);
      expect(file).toContain("〈需求〉");
    }
  }
);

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
      resolve: async () => [normalMember, presetMember]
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
  experimentalDwPreset = true;
  await expect(sendTeamPrompt("ag_preset_on")).resolves.toMatchObject({
    status: "accepted"
  });

  expect(preparedMembers).toEqual([
    [{ id: "member_plain", tools: "full" }],
    [
      { id: "member_plain", tools: "full" },
      { id: "member_preset", tools: "none" }
    ]
  ]);
});
