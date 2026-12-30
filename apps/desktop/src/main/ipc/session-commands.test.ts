import { describe, expect, it, vi } from "vitest";
import {
  getDefaultAcademicAgentProfile,
  DEFAULT_WEMEDIA_STAGES,
  DEFAULT_WEMEDIA_SUBAGENTS,
  getDefaultWeMediaAgentProfile,
  createShortWorkspaceContentRevision,
  createDefaultGeneralSettings,
  defaultBuiltinSubagentSettings,
  CommandEnvelopeSchema,
  createEnvelope,
  type CommandEnvelope,
  type CommandResult
} from "@deepwrite/contracts";
import {
  shortProfile,
  shortWorkspace
} from "../../../../../packages/pi-runtime-adapter/src/short-agent-tools.test-support";
import type { IpcCommandContext } from "./command-types";
import { setNativeLanguage } from "../native-i18n";
import { releaseConversationRun } from "./conversation-operation-guard";
import { handleSessionCommands } from "./session-commands";

describe("session user-input commands", () => {
  it("forwards an answer to the authoritative Agent even when Main's run mirror lags", async () => {
    const payload = {
      sessionId: "session_waiting",
      runId: "run_waiting",
      requestId: "request_scope",
      answers: [{ id: "scope", selectedOptionIds: ["all_with_overview"] }]
    };
    const command = CommandEnvelopeSchema.parse(
      createEnvelope("session.user_input_response", payload, {
        id: "command_user_input",
        context: {
          correlationId: "command_user_input",
          sessionId: payload.sessionId,
          runId: payload.runId
        }
      })
    );
    const requestCommand = vi.fn(async () => ({
      status: "accepted" as const,
      requestId: command.id,
      payload: {
        sessionId: payload.sessionId,
        runId: payload.runId,
        requestId: payload.requestId,
        resolvedAt: "2026-08-22T04:08:00.000Z"
      }
    }));
    const ctx = {
      activeRuns: new Map(),
      supervisor: { requestCommand }
    } as unknown as IpcCommandContext;

    await expect(handleSessionCommands(ctx, command)).resolves.toMatchObject({
      status: "accepted",
      payload: {
        sessionId: payload.sessionId,
        runId: payload.runId,
        requestId: payload.requestId
      }
    });
    expect(requestCommand).toHaveBeenCalledWith(
      "agent",
      expect.objectContaining({
        type: "agent.user_input_response",
        payload
      }),
      10_000
    );
  });
});

describe("session steering commands", () => {
  const payload = {
    sessionId: "session_running",
    runId: "run_running",
    steerId: "steer_rename",
    message: "主角改名林舟"
  };
  const command = CommandEnvelopeSchema.parse(
    createEnvelope("session.steer", payload, {
      id: "command_steer",
      context: {
        correlationId: "command_steer",
        sessionId: payload.sessionId,
        runId: payload.runId
      }
    })
  );
  const settingsStore = (budgetTokens: number) => ({
    list: async () => ({ settings: { contextCompaction: { budgetTokens } } })
  });

  it("forwards a steer to the Agent that owns the run", async () => {
    const requestCommand = vi.fn(async () => ({
      status: "accepted" as const,
      requestId: command.id,
      payload: { ...payload, acceptedAt: "2026-10-28T08:00:00.000Z" }
    }));
    const ctx = {
      activeRuns: new Map(),
      supervisor: { requestCommand },
      requireGeneralSettingsStore: () => settingsStore(64_000)
    } as unknown as IpcCommandContext;

    await expect(handleSessionCommands(ctx, command)).resolves.toMatchObject({
      status: "accepted",
      payload: { steerId: payload.steerId }
    });
    expect(requestCommand).toHaveBeenCalledWith(
      "agent",
      expect.objectContaining({ type: "agent.steer", payload }),
      10_000
    );
  });

  it("rejects a steer over the prompt budget before reaching the Agent", async () => {
    const requestCommand = vi.fn();
    const ctx = {
      activeRuns: new Map(),
      supervisor: { requestCommand },
      requireGeneralSettingsStore: () => settingsStore(1)
    } as unknown as IpcCommandContext;

    await expect(handleSessionCommands(ctx, command)).resolves.toMatchObject({
      status: "rejected",
      error: { code: "session.prompt_budget_exceeded" }
    });
    expect(requestCommand).not.toHaveBeenCalled();
  });

  it("rejects an Agent receipt for a different steer", async () => {
    const ctx = {
      activeRuns: new Map(),
      supervisor: {
        requestCommand: vi.fn(async () => ({
          status: "accepted" as const,
          requestId: command.id,
          payload: {
            ...payload,
            steerId: "steer_other",
            acceptedAt: "2026-10-28T08:00:00.000Z"
          }
        }))
      },
      requireGeneralSettingsStore: () => settingsStore(64_000)
    } as unknown as IpcCommandContext;

    await expect(handleSessionCommands(ctx, command)).resolves.toMatchObject({
      status: "rejected",
      error: { code: "ipc.invalid_agent_steer_result" }
    });
  });
});

const searchSettings = {
  providerId: "deepseek" as const,
  baseUrl: "https://search.example.test",
  apiKey: "invalid-test-search-key",
  maxResults: 8,
  perRunCallLimit: 20
};

function promptFixture(
  resolveWebSearch?: () => Promise<unknown>,
  overrides: Record<string, unknown> = {}
) {
  const requestCommand = vi.fn(
    async (
      _worker: string,
      command: CommandEnvelope
    ): Promise<CommandResult> => ({
      status: "accepted",
      requestId: command.id,
      payload:
        command.type === "catalog.queryMaterials"
          ? { status: "ok", entries: [], total: 0, notices: [] }
          : {
              sessionId: "session_workspace_search",
              runId: "run_workspace_search",
              runtime: {
                mode: "provider",
                provider: "openai",
                model: "writer-model"
              },
              acceptedAt: "2026-10-17T00:00:00.000Z"
            }
    })
  );
  const resolveModel = vi.fn(async () => ({
    id: "writer",
    label: "Writer",
    provider: "openai",
    modelId: "writer-model",
    api: "openai-completions",
    baseUrl: "https://api.example.test/v1",
    reasoning: false,
    defaultThinkingLevel: "off",
    thinkingLevelOptions: ["low", "high"],
    temperatureOptions: [0.1, 0.7, 1],
    apiKey: "invalid-test-model-key"
  }));
  const ctx = {
    activeRuns: new Map(),
    terminalRuns: new Set(),
    pendingUsageContexts: new Map(),
    supervisor: { requestCommand },
    requireModelConfigStore: () => ({ resolve: resolveModel }),
    requireAgentTeamConfigStore: () => ({}),
    requireLibraryAgentConfigStore: () => ({}),
    requireGeneralSettingsStore: () => ({
      list: async () => ({
        settings: { contextCompaction: { enabled: false, budgetTokens: 16000 } }
      })
    }),
    ...(resolveWebSearch ? { resolveWebSearch } : {}),
    ...overrides
  } as unknown as IpcCommandContext;
  const prompt = (payload: Record<string, unknown> = {}) =>
    CommandEnvelopeSchema.parse(
      createEnvelope(
        "session.prompt",
        {
          sessionId: "session_workspace_search",
          message: "查一下近期同类题材",
          modelId: "writer",
          ...payload
        },
        {
          id: "command_workspace_search",
          context: { sessionId: "session_workspace_search" }
        }
      )
    );
  // The agent.prompt Main hands to the Agent, not Core's catalog queries.
  const internalPayload = () =>
    (
      requestCommand.mock.calls.find(([worker]) => worker === "agent")![1] as {
        payload: Record<string, unknown>;
      }
    ).payload;
  return { ctx, prompt, internalPayload, resolveModel };
}

function teamFixture(
  webSearchMode: "inherit" | "on" | "off" | undefined,
  resolveWebSearch = vi.fn(async () => searchSettings)
) {
  const members = [
    {
      id: "member_check",
      name: "查证员",
      description: "查证公开资料",
      systemPrompt: "只做查证。",
      enabled: true,
      agentMode: "standard" as const,
      modelMode: "inherit" as const,
      ...(webSearchMode ? { webSearchMode } : {})
    }
  ];
  const fixture = promptFixture(resolveWebSearch, {
    requireWorkspaceAgentConfigStore: () => ({
      resolveForWorkspace: async () => shortProfile()
    }),
    requireAgentTeamConfigStore: () => ({
      resolve: async () => ({ members, usage: [], parallelSubagents: false }),
      // Built-in managers off: no management context is attached.
      list: async () => ({
        builtinSubagents: {
          skill: { enabled: false, description: "" },
          material: { enabled: false, description: "" },
          team: { enabled: false, description: "管理团队" }
        }
      })
    })
  });
  const prompt = (payload: Record<string, unknown> = {}) =>
    fixture.prompt({
      agentTeamMode: "team",
      workspaceContext: { shortWorkspace: shortWorkspace() },
      ...payload
    });
  return { ...fixture, prompt, resolveWebSearch };
}

describe("site agent admission", () => {
  it.each([
    {},
    {
      workspaceContext: { shortWorkspace: shortWorkspace() },
      virtualDirectoryBookId: shortWorkspace().id
    }
  ])(
    "rejects unsupported workspaces before requesting any ticket",
    async (payload) => {
      const { ctx, prompt, resolveModel } = promptFixture();
      const model = {
        ...(await resolveModel()),
        executionMode: "official_agent",
        apiKey: ""
      };
      resolveModel.mockResolvedValue(model);
      await expect(
        handleSessionCommands(ctx, prompt(payload))
      ).resolves.toMatchObject({
        status: "rejected",
        error: { code: "official_agent.work_required" }
      });
      expect(ctx.supervisor.requestCommand).not.toHaveBeenCalled();
    }
  );
});

describe("virtual directory writing turns", () => {
  it("retains writing and material access without shared management privileges", async () => {
    const workspace = shortWorkspace();
    const { ctx, prompt, internalPayload } = teamFixture(undefined);
    const list = vi.fn();
    const teams = ctx.requireAgentTeamConfigStore();
    teams.list = list;
    ctx.requireAgentTeamConfigStore = () => teams;
    const result = await handleSessionCommands(
      ctx,
      prompt({
        virtualDirectoryBookId: workspace.id,
        writeApprovalMode: "request-approval"
      })
    );
    expect(result).toMatchObject({ status: "accepted" });
    expect(list).not.toHaveBeenCalled();
    const payload = internalPayload();
    expect(payload).toMatchObject({
      virtualDirectoryBookId: workspace.id,
      writeApprovalMode: "request-approval",
      subagentDefinitions: expect.any(Array),
      workspaceContext: { shortWorkspace: { id: workspace.id } }
    });
    const active = ctx.activeRuns.get("run_workspace_search");
    expect(active?.materialScope?.bookId).toBe(workspace.id);
    for (const key of [
      "libraryManagement",
      "teamManagement",
      "presetManagement"
    ]) {
      expect(payload).not.toHaveProperty(key);
      expect(active).not.toHaveProperty(key + "Scope");
    }
  });
  it("rejects a switched target before preparing a run", async () => {
    const { ctx, prompt, resolveModel } = teamFixture(undefined);
    expect(
      await handleSessionCommands(
        ctx,
        prompt({ virtualDirectoryBookId: "other" })
      )
    ).toMatchObject({
      status: "rejected",
      error: { code: "agent.invalid_workspace" }
    });
    expect(resolveModel).not.toHaveBeenCalled();
  });
});

describe("session prompt management permissions", () => {
  function fixture() {
    const list = vi.fn(async () => ({
      builtinSubagents: defaultBuiltinSubagentSettings()
    }));
    const teams = { list };
    const { ctx, prompt, internalPayload } = promptFixture(undefined, {
      requireWorkspaceAgentConfigStore: () => ({
        resolveForWorkspace: async () => shortProfile()
      }),
      requireAgentTeamConfigStore: () => teams,
      requireGeneralSettingsStore: () => ({
        list: async () => ({ settings: createDefaultGeneralSettings() })
      })
    });
    const send = () =>
      handleSessionCommands(
        ctx,
        prompt({ workspaceContext: { shortWorkspace: shortWorkspace() } })
      );
    return { ctx, send, internalPayload, teams };
  }

  it("uses one snapshot for all managers and observes revocation on the next turn", async () => {
    const { ctx, send, internalPayload, teams } = fixture();
    const granted = defaultBuiltinSubagentSettings();
    granted.team.enabled = true;
    granted.preset.enabled = true;
    teams.list.mockResolvedValueOnce({ builtinSubagents: granted });

    expect(await send()).toMatchObject({ status: "accepted" });
    const scope = { bookType: "short", bookId: shortWorkspace().id };
    expect(internalPayload()).toMatchObject({
      teamManagement: { scope },
      presetManagement: { scope }
    });
    expect(teams.list).toHaveBeenCalledOnce();
    expect(teams.list.mock.contexts[0]).toBe(teams);
    const run = ctx.activeRuns.get("run_workspace_search")!;
    releaseConversationRun(ctx.activeRuns, run.sessionId, run.promptRequestId!);
    ctx.activeRuns.clear();

    expect(await send()).toMatchObject({ status: "accepted" });
    expect(teams.list).toHaveBeenCalledTimes(2);
    const next = ctx.activeRuns.get("run_workspace_search");
    expect(next).not.toHaveProperty("teamManagementScope");
    expect(next).not.toHaveProperty("presetManagementScope");
  });

  it("retries a failed snapshot on the next prompt in the same session", async () => {
    const { ctx, send, teams } = fixture();
    teams.list.mockRejectedValueOnce(new Error("Invalid bindings"));
    expect(await send()).toMatchObject({
      status: "rejected",
      error: { code: "ipc.agent_command_failed", message: "Invalid bindings" }
    });
    expect(teams.list).toHaveBeenCalledOnce();
    expect(ctx.pendingUsageContexts.size).toBe(0);
    expect(await send()).toMatchObject({ status: "accepted" });
    expect(teams.list).toHaveBeenCalledTimes(2);
  });

  it("skips the team list without a work scope", async () => {
    const list = vi.fn();
    const { ctx, prompt } = promptFixture(undefined, {
      requireAgentTeamConfigStore: () => ({ list })
    });
    expect(await handleSessionCommands(ctx, prompt())).toMatchObject({
      status: "accepted"
    });
    expect(list).not.toHaveBeenCalled();
  });
});

describe("session prompt web search", () => {
  it("tells the Agent which language the system prompt should use", async () => {
    try {
      for (const [language, system, expected] of [
        ["en-US", "zh-CN", "en-US"],
        ["auto", "zh-Hans-CN", "zh-CN"],
        ["auto", "en-GB", "en-US"]
      ] as const) {
        setNativeLanguage(language, system);
        const { ctx, prompt, internalPayload } = promptFixture(undefined);
        await handleSessionCommands(ctx, prompt());
        expect(internalPayload().promptLocale).toBe(expected);
      }
    } finally {
      setNativeLanguage("zh-CN", "zh-CN");
    }
  });

  it("hands the settings Main resolved to the Agent when the user switched search on", async () => {
    const { ctx, prompt, internalPayload } = promptFixture(
      async () => searchSettings
    );
    await expect(
      handleSessionCommands(ctx, prompt({ webSearchEnabled: true }))
    ).resolves.toMatchObject({ status: "accepted" });
    expect(internalPayload().webSearch).toEqual(searchSettings);
    expect(internalPayload().webSearchEnabled).toBe(true);
  });

  it("does not even read the settings while the switch is off", async () => {
    const resolve = vi.fn(async () => searchSettings);
    const { ctx, prompt, internalPayload } = promptFixture(resolve);
    await handleSessionCommands(ctx, prompt());
    await handleSessionCommands(ctx, prompt({ webSearchEnabled: false }));
    expect(resolve).not.toHaveBeenCalled();
    expect(internalPayload()).not.toHaveProperty("webSearch");
  });

  it("sends no search settings while search is off, unconfigured or unavailable", async () => {
    for (const resolve of [async () => undefined, undefined]) {
      const { ctx, prompt, internalPayload } = promptFixture(resolve);
      await handleSessionCommands(ctx, prompt({ webSearchEnabled: true }));
      expect(internalPayload()).not.toHaveProperty("webSearch");
    }
  });

  it("reads the settings for an always-on team member while the main switch is off", async () => {
    const { ctx, prompt, internalPayload, resolveWebSearch } =
      teamFixture("on");
    await expect(handleSessionCommands(ctx, prompt())).resolves.toMatchObject({
      status: "accepted"
    });
    expect(resolveWebSearch).toHaveBeenCalledTimes(1);
    expect(internalPayload().webSearch).toEqual(searchSettings);
    expect(internalPayload()).not.toHaveProperty("webSearchEnabled");
  });

  it.each(["inherit", "off", undefined] as const)(
    "reads nothing for a team member in %s mode while the main switch is off",
    async (mode) => {
      const { ctx, prompt, internalPayload, resolveWebSearch } =
        teamFixture(mode);
      await handleSessionCommands(ctx, prompt());
      expect(resolveWebSearch).not.toHaveBeenCalled();
      expect(internalPayload()).not.toHaveProperty("webSearch");
    }
  );

  it("still reads the settings for a following member when the main switch is on", async () => {
    const { ctx, prompt, internalPayload } = teamFixture("inherit");
    await handleSessionCommands(ctx, prompt({ webSearchEnabled: true }));
    expect(internalPayload().webSearch).toEqual(searchSettings);
    expect(internalPayload().webSearchEnabled).toBe(true);
  });

  it("never lets the Renderer choose the settings or a key", async () => {
    const { ctx, prompt, internalPayload } = promptFixture(
      async () => searchSettings
    );
    const forged = {
      ...searchSettings,
      apiKey: "invalid-forged-key",
      baseUrl: "https://evil.example.test"
    };
    await handleSessionCommands(
      ctx,
      prompt({ webSearch: forged, webSearchEnabled: true })
    );
    expect(internalPayload().webSearch).toEqual(searchSettings);
    expect(JSON.stringify(internalPayload())).not.toContain(
      "invalid-forged-key"
    );
  });
});

it("reserves all writable domain libraries for a library-agent run", async () => {
  const { materialWorkspace, profile } =
    await import("../../../../../packages/pi-runtime-adapter/src/library-agent-tools/library-tools.test-support");
  const { ctx, prompt } = promptFixture(undefined, {
    requireLibraryAgentConfigStore: () => ({
      resolve: async () => profile("material")
    })
  });
  const workspace = materialWorkspace({
    readableLibraries: [
      {
        libraryId: "material-library-1",
        title: "Focus",
        kind: "plot",
        readOnly: false,
        entryCount: 2
      },
      {
        libraryId: "other",
        title: "Other",
        kind: "mixed",
        readOnly: false,
        entryCount: 0
      },
      {
        libraryId: "readonly",
        title: "Read only",
        kind: "other",
        readOnly: true,
        entryCount: 0
      }
    ]
  });
  const result = await handleSessionCommands(
    ctx,
    prompt({ workspaceContext: { libraryWorkspace: workspace } })
  );
  expect(result?.status).toBe("accepted");
  expect([...ctx.activeRuns.values()][0]).toMatchObject({
    libraryAgentScope: { domain: "material" },
    externalResourceIds: [
      "library-domain:material",
      "material-library-1",
      "other"
    ]
  });
});

function columnWorkspace() {
  return {
    id: "book-column",
    title: "专栏",
    genre: "行业分析",
    agentsMd: "语气",
    existingImagePaths: [],
    activeStageId: "body",
    stages: DEFAULT_WEMEDIA_STAGES.map((stage) => ({
      ...stage,
      revision: createShortWorkspaceContentRevision(""),
      characterCount: 0
    }))
  };
}
function academicWorkspace() {
  const metric = (id: string) => ({
    id,
    title: id,
    revision: createShortWorkspaceContentRevision(""),
    characters: 0
  });
  return {
    id: "paper",
    title: "论文",
    subtype: "empirical_paper",
    citationStyle: "apa",
    foundation: {
      thesisOverview: metric("overview"),
      terminology: metric("terms"),
      cards: []
    },
    frameworkStages: [
      {
        id: "intro",
        title: "引言",
        description: "背景",
        enabled: true,
        document: metric("intro")
      }
    ],
    manuscript: {
      chapters: [],
      sections: [
        {
          id: "section",
          title: "正文",
          order: 1,
          brief: metric("brief"),
          body: metric("body"),
          state: metric("state")
        }
      ]
    }
  };
}

it.each(["wemedia", "academic"] as const)(
  "uses the session or global defaults instead of legacy %s lead model settings",
  async (type) => {
    const workspaceContext =
      type === "wemedia"
        ? { wemediaWorkspace: columnWorkspace() }
        : { academicWorkspace: academicWorkspace() };
    for (const session of [
      { modelId: undefined },
      { modelId: "writer", thinkingLevel: "high" }
    ]) {
      const legacy = {
        modelMode: "custom",
        modelId: "retired",
        thinkingLevel: "off",
        temperature: 0.1
      };
      const { ctx, prompt, internalPayload, resolveModel } =
        teamFixture(undefined);
      Object.assign(ctx, {
        requireWeMediaAgentConfigStore: () => ({
          resolve: async () => ({
            ...getDefaultWeMediaAgentProfile(),
            ...legacy
          })
        }),
        requireAcademicAgentConfigStore: () => ({
          resolve: async () => ({
            ...getDefaultAcademicAgentProfile("academic"),
            ...legacy
          })
        })
      });
      await expect(
        handleSessionCommands(
          ctx,
          prompt({ agentTeamMode: "normal", workspaceContext, ...session })
        )
      ).resolves.toMatchObject({ status: "accepted" });
      expect(resolveModel).toHaveBeenCalledWith(session.modelId, "session");
      expect(internalPayload()).toMatchObject({
        thinkingLevel: session.thinkingLevel ?? "off"
      });
      expect(internalPayload().modelId).toBe(session.modelId);
      expect(internalPayload().temperature).toBe(
        session.thinkingLevel ? undefined : 0.7
      );
    }
  }
);

it("forwards the WeMedia lead, all five members and the scoped workspace to the Agent", async () => {
  const wemediaWorkspace = columnWorkspace();
  const resolve = vi.fn(async () => ({
    members: [...DEFAULT_WEMEDIA_SUBAGENTS],
    usage: [],
    parallelSubagents: false
  }));
  const { ctx, prompt, internalPayload } = promptFixture(undefined, {
    requireWeMediaAgentConfigStore: () => ({
      resolve: async () => getDefaultWeMediaAgentProfile()
    }),
    requireAgentTeamConfigStore: () => ({
      resolve,
      list: async () => ({
        builtinSubagents: {
          skill: { enabled: false, description: "" },
          material: { enabled: false, description: "" },
          team: { enabled: false, description: "管理团队" }
        }
      })
    })
  });
  const result = await handleSessionCommands(
    ctx,
    prompt({
      agentTeamMode: "team",
      workspaceContext: { wemediaWorkspace }
    })
  );
  expect(result).toMatchObject({ status: "accepted" });
  expect(resolve).toHaveBeenCalledWith(
    "wemedia",
    "wemedia",
    wemediaWorkspace.id
  );
  expect(internalPayload()).toMatchObject({
    wemediaAgentProfile: { id: "wemedia" },
    workspaceContext: { wemediaWorkspace },
    subagentDefinitions: DEFAULT_WEMEDIA_SUBAGENTS.map(({ id }) => ({ id }))
  });
});

it.each([
  ["codex", "normal"],
  ["claude-code", "normal"],
  ["pi", "normal"],
  ["pi", "team"],
  ["pi", "missing"]
] as const)(
  "maps the WeMedia runtime for %s in %s mode",
  async (provider, mode) => {
    const team = mode !== "normal";
    const preparePiTeam = vi.fn(async () =>
      mode === "missing" ? undefined : "/test/pi-subagents"
    );
    const members = team ? [...DEFAULT_WEMEDIA_SUBAGENTS] : [];
    const wemediaWorkspace = columnWorkspace();
    const mapping = {
      workId: wemediaWorkspace.id,
      cwd: "/tmp/works/" + wemediaWorkspace.id,
      home: "/tmp/home",
      tmp: "/tmp/tmp",
      sessionsFile: "/tmp/sessions.json",
      activePaths: ["materials/lib/note.md"],
      subagents: members.map(({ id, name }, index) => ({
        id,
        name,
        nativeName: "role-" + index
      }))
    };
    const coreCalls: CommandEnvelope[] = [];
    const { ctx, prompt, internalPayload } = promptFixture(undefined, {
      antigravityBridgeEntry: "/tmp/bridge.js",
      localAgent: {
        [provider]: {
          requireEnabled: vi.fn(),
          beginRun: vi.fn(async () => ({
            release: vi.fn(),
            preparePiTeam,
            launch: {
              provider,
              executable: "/usr/local/bin/" + provider,
              version: "1.0.0",
              cwd: mapping.cwd,
              tmp: mapping.tmp,
              identity: "local-account"
            }
          }))
        }
      },
      requireWeMediaAgentConfigStore: () => ({
        resolve: async () => getDefaultWeMediaAgentProfile()
      }),
      requireAgentTeamConfigStore: () => ({
        resolve: async () => ({
          members,
          usage: [],
          parallelSubagents: false
        }),
        list: async () => ({
          builtinSubagents: {
            skill: { enabled: false, description: "" },
            material: { enabled: false, description: "" },
            team: { enabled: false, description: "" }
          }
        })
      })
    });
    const originalRequest = ctx.supervisor.requestCommand;
    ctx.supervisor.requestCommand = vi.fn(async (target, command, timeout) => {
      if (
        target === "core" &&
        command.type === "core.antigravity_prepare_work"
      ) {
        coreCalls.push(command);
        return {
          status: "accepted" as const,
          requestId: command.id,
          payload: mapping
        };
      }
      return originalRequest(target, command, timeout);
    });
    const result = await handleSessionCommands(
      ctx,
      prompt({
        agentTeamMode: team ? "team" : "normal",
        externalAgent: { provider, model: "test-model" },
        workspaceContext: { wemediaWorkspace }
      })
    );
    expect(preparePiTeam).toHaveBeenCalledTimes(team ? 1 : 0);
    if (mode === "missing") {
      expect(result).toMatchObject({
        status: "rejected",
        error: { code: "local_agent.install" }
      });
      return;
    }
    expect(result).toMatchObject({ status: "accepted" });
    expect(coreCalls).toHaveLength(1);
    expect(coreCalls[0]!.payload).toMatchObject({
      workId: wemediaWorkspace.id,
      workType: "wemedia"
    });
    expect(internalPayload()).toMatchObject({
      externalAgent: { provider, model: "test-model" },
      externalAgentRuntime: {
        provider,
        workId: wemediaWorkspace.id,
        cwd: mapping.cwd,
        activePaths: mapping.activePaths,
        ...(team
          ? {
              piSubagentsPath: "/test/pi-subagents",
              members: mapping.subagents.map(({ nativeName }) => ({
                nativeName
              }))
            }
          : {})
      },
      wemediaAgentProfile: { id: "wemedia" }
    });
  }
);
