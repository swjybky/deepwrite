import {
  CommandEnvelopeSchema,
  createEnvelope,
  type AntigravitySetupState,
  type CommandEnvelope,
  type CommandResult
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
    expect(prompt.payload.antigravityRuntime).toMatchObject(mapping);
    ctx.activeRuns.delete(runId);
    releaseConversationRun(ctx.activeRuns, sessionId, prompt.id);
  }
  expect(request).not.toHaveBeenCalled();
});

it("starts a long Antigravity run with the current profile, scoped materials and no team", async () => {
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
  const requireAgentTeamConfigStore = vi.fn(() => {
    throw new Error("Team lookup should not run");
  });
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
    rules: expect.stringContaining("single agent")
  });
  expect(prepare.payload).not.toHaveProperty("members");
  expect(prompt.payload).toMatchObject({
    externalAgent: selection,
    antigravityRuntime: longMapping,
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
  expect(requireAgentTeamConfigStore).not.toHaveBeenCalled();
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
    delegation: "委派时把所需的作品文档内容附在委派说明里",
    memberNote:
      "你不能直接访问作品文档；所需正文或设定由主智能体在委派时附上。你只能读写映射目录里的素材、技能副本，并把结果交回主智能体。"
  },
  {
    locale: "en-US",
    delegation:
      "include the needed work document content in the delegation prompt",
    memberNote:
      "You cannot access work documents directly; the main agent will include the needed manuscript or story notes when delegating. Read and write only material and skill copies in the mapped directory, and return your results to the main agent."
  }
] as const)(
  "writes localized team instructions and member files ($locale)",
  async ({ locale, delegation, memberNote }) => {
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
        payload: await prepareAntigravityMapping(root, command.payload, catalog)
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
    const { cwd } = await antigravity.prepareAntigravityWork(
      request,
      workId,
      profile,
      locale,
      [member]
    );
    const agentsDir = join(cwd, ".agents", "agents");
    const agents = await readdir(agentsDir);
    expect(agents).toHaveLength(1);
    const memberFile = await readFile(join(agentsDir, agents[0]!), "utf8");
    expect(memberFile).toContain("tools: [read_file, edit_file, write_file]\n");
    expect(memberFile).not.toMatch(/mcp_|run_command/u);
    expect(memberFile).toContain(
      `---\n${member.systemPrompt}\n\n${memberNote}\n`
    );

    const readInstructions = () =>
      Promise.all([
        readFile(join(cwd, "AGENTS.md"), "utf8"),
        readFile(join(cwd, ".agents", "rules", "deepwrite.md"), "utf8")
      ]);
    const [instructions, rules] = await readInstructions();
    expect(instructions).toContain(delegation);
    expect(instructions).toContain(
      `${JSON.stringify(member.name)}: ${agents[0]!.replace(/\.md$/u, "")}`
    );
    expect(rules).toContain(delegation);
    await antigravity.prepareAntigravityWork(
      request,
      workId,
      profile,
      locale,
      []
    );
    expect(await readdir(agentsDir)).toEqual([]);
    expect(
      (await readInstructions()).every((file) => file.includes(delegation))
    ).toBe(true);

    await antigravity.prepareAntigravityWork(request, workId, profile, locale);
    expect(
      (await readInstructions()).every((file) => !file.includes(delegation))
    ).toBe(true);
  }
);
