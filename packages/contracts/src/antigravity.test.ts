import { describe, expect, it } from "vitest";
import {
  AntigravityAccountEmailSchema,
  AntigravityAccountRecordSchema,
  AntigravityAccountVerificationResultSchema,
  AntigravityCatalogResultSchema,
  AntigravityStatusSchema,
  AntigravitySetupStateSchema,
  AntigravityUsageResultSchema,
  createAntigravityProcessEnvironment
} from "./antigravity";
import { createEnvelope } from "./envelope";
import { CommandEnvelopeSchema, SystemEventEnvelopeSchema } from "./system";
import {
  AgentPromptCommandPayloadSchema,
  SessionPromptCommandPayloadSchema
} from "./session/commands";
import { shortWorkspaceRuntimeFixture } from "./index.test-support";
import { DEFAULT_SCRIPT_WORKSPACE_AGENT_PROFILES } from "./script-agent-settings";
import {
  createShortWorkspaceContentRevision,
  DEFAULT_SHORT_WORKSPACE_AGENT_PROFILES
} from "./workspace";
import { DEFAULT_LONG_AGENT_PROFILES } from "./long-workspace";
import { DEFAULT_WEMEDIA_AGENT_PROFILES } from "./wemedia-agent-defaults";
import { DEFAULT_WEMEDIA_STAGES } from "./wemedia-book";

const setupTimestamp = "2026-11-29T08:00:00.000Z";
const prompt = {
  sessionId: "session_1",
  message: "Write one sentence.",
  externalAgent: {
    provider: "antigravity",
    model: "synthetic-writer",
    thoughtLevel: "low"
  },
  workspaceContext: { shortWorkspace: shortWorkspaceRuntimeFixture() }
};

describe("Antigravity setup contract", () => {
  const setup = {
    enabled: true,
    platformSupported: true,
    executable: {
      state: "ready",
      source: "local",
      version: "1.5.20",
      supportsLogin: true
    },
    install: { state: "idle" },
    account: { state: "unknown" },
    catalog: {
      models: [],
      fetching: false,
      autoAttempted: true,
      lastRefreshError: {
        reason: "sign_in_required",
        at: "2026-11-29T08:00:00.000Z"
      }
    },
    loginActive: false,
    runActive: false
  };
  it("accepts the setup commands and rejects unknown catalog modes", () => {
    for (const type of [
      "setupState",
      "detect",
      "checkUpdate",
      "download",
      "cancelDownload",
      "install",
      "verifyAccount",
      "login.start"
    ]) {
      expect(
        CommandEnvelopeSchema.safeParse(
          createEnvelope(`antigravity.${type}`, {}, { id: "setup" })
        ).success
      ).toBe(true);
    }
    for (const mode of ["read", "auto", "refresh"]) {
      expect(
        CommandEnvelopeSchema.safeParse(
          createEnvelope("antigravity.catalog", { mode }, { id: "catalog" })
        ).success
      ).toBe(true);
    }
    expect(
      CommandEnvelopeSchema.safeParse(
        createEnvelope(
          "antigravity.catalog",
          { mode: "other" },
          { id: "catalog" }
        )
      ).success
    ).toBe(false);
  });

  it("carries the full setup state while stripping private metadata and keeping the old status API path-free", () => {
    const event = SystemEventEnvelopeSchema.parse(
      createEnvelope(
        "antigravity.setupChanged",
        {
          ...setup,
          executable: {
            ...setup.executable,
            path: "/synthetic/executable",
            fingerprint: "a".repeat(64)
          },
          loginCode: "synthetic-only"
        },
        { id: "setup_changed" }
      )
    );
    expect(event.payload).toEqual(setup);
    expect(
      AntigravitySetupStateSchema.safeParse({
        ...setup,
        executable: { ...setup.executable, source: "internal" }
      }).success
    ).toBe(false);
    const models = [
      { id: "synthetic", name: "Synthetic model", thoughtLevels: [] }
    ];
    expect(
      AntigravityStatusSchema.parse({
        state: "ready",
        version: "1.5.20",
        models,
        executable: "/synthetic/path"
      })
    ).toEqual({ state: "ready", version: "1.5.20", models });
  });

  it("validates optional Google account email across setup, record, verification, and catalog schemas while stripping private fields", () => {
    const validEmail = "writer.test+agy@example.com";
    expect(AntigravityAccountEmailSchema.parse(`  ${validEmail}  `)).toBe(
      validEmail
    );
    expect(
      AntigravityAccountRecordSchema.parse({
        state: "signed_in",
        lastVerifiedAt: setupTimestamp,
        email: ` ${validEmail} `,
        token: "secret-should-strip"
      })
    ).toEqual({
      state: "signed_in",
      lastVerifiedAt: setupTimestamp,
      email: validEmail
    });
    expect(
      AntigravitySetupStateSchema.parse({
        ...setup,
        account: {
          state: "signed_in",
          lastVerifiedAt: setupTimestamp,
          email: validEmail,
          keyringSecret: "secret-should-strip"
        }
      }).account
    ).toEqual({
      state: "signed_in",
      lastVerifiedAt: setupTimestamp,
      email: validEmail
    });
    expect(
      AntigravityAccountVerificationResultSchema.parse({
        state: "verified",
        email: validEmail,
        rawLog: "secret-should-strip"
      })
    ).toEqual({
      state: "verified",
      email: validEmail
    });
    expect(
      AntigravityAccountVerificationResultSchema.parse({
        state: "verified"
      })
    ).toEqual({ state: "verified" });
    const models = [
      { id: "synthetic", name: "Synthetic model", thoughtLevels: [] }
    ];
    expect(
      AntigravityCatalogResultSchema.parse({
        state: "ready",
        models,
        email: validEmail,
        oauthToken: "secret-should-strip"
      })
    ).toEqual({
      state: "ready",
      models,
      email: validEmail
    });

    for (const badEmail of [
      "",
      "   ",
      "not-an-email",
      "@example.com",
      `${"a".repeat(310)}@example.com`
    ]) {
      expect(AntigravityAccountEmailSchema.safeParse(badEmail).success).toBe(
        false
      );
      expect(
        AntigravityAccountRecordSchema.safeParse({
          state: "signed_in",
          email: badEmail
        }).success
      ).toBe(false);
      expect(
        AntigravitySetupStateSchema.safeParse({
          ...setup,
          account: { state: "signed_in", email: badEmail }
        }).success
      ).toBe(false);
      expect(
        AntigravityAccountVerificationResultSchema.safeParse({
          state: "verified",
          email: badEmail
        }).success
      ).toBe(false);
      expect(
        AntigravityCatalogResultSchema.safeParse({
          state: "ready",
          models,
          email: badEmail
        }).success
      ).toBe(false);
    }
  });

  it("validates antigravity.usage command envelopes and usage result payloads", () => {
    expect(
      CommandEnvelopeSchema.safeParse(
        createEnvelope("antigravity.usage", {}, { id: "usage_cmd" })
      ).success
    ).toBe(true);
    expect(
      CommandEnvelopeSchema.safeParse(
        createEnvelope(
          "antigravity.usage",
          { unexpected: true },
          { id: "usage_bad" }
        )
      ).success
    ).toBe(false);

    const ready = {
      state: "ready",
      fetchedAt: setupTimestamp,
      description: "Within each group, models share limits.",
      groups: [
        {
          name: "Gemini Models",
          description: "Models within this group: Gemini 4 Neon",
          buckets: [
            {
              id: "gemini-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              description: "Refreshes in 4 days.",
              remainingFraction: 0.65,
              resetAt: "2026-12-08T06:06:31.000Z"
            },
            {
              id: "gemini-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remainingFraction: 1
            }
          ]
        }
      ]
    };
    expect(AntigravityUsageResultSchema.parse(ready)).toEqual(ready);
    expect(
      AntigravityUsageResultSchema.safeParse({
        state: "failed",
        reason: "sign_in_required"
      }).success
    ).toBe(true);
    expect(
      AntigravityUsageResultSchema.safeParse({
        state: "failed",
        reason: "unknown_reason"
      }).success
    ).toBe(false);
    expect(
      AntigravityUsageResultSchema.safeParse({
        ...ready,
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              {
                id: "gemini-weekly",
                name: "Weekly Limit Remaining",
                remainingFraction: 1.5
              }
            ]
          }
        ]
      }).success
    ).toBe(false);
  });
});

describe("Antigravity prompt contract", () => {
  it("accepts Antigravity but not other providers or an unbound turn", () => {
    expect(SessionPromptCommandPayloadSchema.safeParse(prompt).success).toBe(
      true
    );
    for (const candidate of [
      { ...prompt, workspaceContext: undefined },
      {
        ...prompt,
        externalAgent: { ...prompt.externalAgent, provider: "other" }
      }
    ]) {
      expect(
        SessionPromptCommandPayloadSchema.safeParse(candidate).success
      ).toBe(false);
    }
  });

  it("binds Antigravity to the active long book and accepts mapped members", () => {
    const bookId = "longbook_fixture";
    const externalAgentRuntime = {
      provider: "antigravity",
      workId: bookId,
      cwd: "/placeholder/work",
      home: "/placeholder/home",
      tmp: "/placeholder/tmp",
      sessionsFile: "/placeholder/sessions.json",
      executable: "/placeholder/agy",
      bridgeCommand: "/placeholder/deepwrite",
      bridgeEntry: "/placeholder/bridge.js"
    };
    const longPrompt = {
      ...prompt,
      workspaceContext: {
        longWorkspace: {
          bookId,
          title: "Synthetic novel",
          activeRoot: "draft",
          activeAgentId: "long",
          navigation: {
            schemaVersion: 1,
            bookId,
            updatedAt: setupTimestamp,
            counts: {
              worldbuildingCategories: 0,
              characters: 0,
              volumes: 0,
              arcs: 0,
              chapterCards: 0,
              storyEvents: 0,
              foreshadowingThreads: 0,
              committedChapters: 0
            },
            worldbuilding: [],
            characters: [],
            volumes: [],
            arcs: [],
            chapterCards: [],
            committedThroughChapterId: null
          }
        }
      }
    };
    const internal = {
      ...longPrompt,
      longAgentProfile: DEFAULT_LONG_AGENT_PROFILES[0],
      externalAgentRuntime
    };
    expect(
      SessionPromptCommandPayloadSchema.safeParse(longPrompt).success
    ).toBe(true);
    expect(AgentPromptCommandPayloadSchema.safeParse(internal).success).toBe(
      true
    );
    expect(
      AgentPromptCommandPayloadSchema.safeParse({
        ...internal,
        externalAgentRuntime: {
          ...externalAgentRuntime,
          workId: prompt.workspaceContext.shortWorkspace.id
        }
      }).success
    ).toBe(false);
    const mapping = {
      workId: bookId,
      workType: "long",
      instructions: "Synthetic",
      rules: "Synthetic rules",
      members: []
    };
    const mappingCommand = (payload: object) =>
      CommandEnvelopeSchema.safeParse(
        createEnvelope("core.antigravity_prepare_work", payload, {
          id: "prepare"
        })
      );
    const member = {
      id: "reviewer",
      name: "Reviewer",
      description: "Checks facts",
      prompt: "Synthetic role",
      mcp: true
    };
    expect(mappingCommand(mapping).success).toBe(true);
    expect(mappingCommand({ ...mapping, members: [member] }).success).toBe(
      true
    );
    expect(
      mappingCommand({
        ...mapping,
        members: [{ ...member, mcp: false, tools: "none" }]
      }).success
    ).toBe(true);
    expect(
      mappingCommand({
        ...mapping,
        members: [{ ...member, tools: "invalid" }]
      }).success
    ).toBe(false);
    const { mcp: _mcp, ...withoutMcp } = member;
    expect(mappingCommand({ ...mapping, members: [withoutMcp] }).success).toBe(
      false
    );
    expect(
      CommandEnvelopeSchema.safeParse(
        createEnvelope(
          "antigravity.mappingChanges",
          { workId: bookId },
          { id: "changes" }
        )
      ).success
    ).toBe(true);
    expect(
      mappingCommand({ ...mapping, workType: "short", members: [] }).success
    ).toBe(false);
  });

  it("requires the trusted utility launch metadata to belong to the same work", () => {
    const internalPrompt = {
      ...prompt,
      agentProfile: DEFAULT_SHORT_WORKSPACE_AGENT_PROFILES[0]
    };
    const externalAgentRuntime = {
      provider: "antigravity",
      workId: prompt.workspaceContext.shortWorkspace.id,
      cwd: "/placeholder/work",
      home: "/placeholder/home",
      tmp: "/placeholder/tmp",
      sessionsFile: "/placeholder/sessions.json",
      executable: "/placeholder/agy",
      bridgeCommand: "/placeholder/deepwrite",
      bridgeEntry: "/placeholder/bridge.js"
    };
    expect(
      AgentPromptCommandPayloadSchema.safeParse(internalPrompt).success
    ).toBe(false);
    expect(
      AgentPromptCommandPayloadSchema.safeParse({
        ...internalPrompt,
        externalAgentRuntime
      }).success
    ).toBe(true);
    expect(
      AgentPromptCommandPayloadSchema.safeParse({
        ...internalPrompt,
        externalAgentRuntime: { ...externalAgentRuntime, workId: "book_other" }
      }).success
    ).toBe(false);
  });

  it("accepts script workspace prompts, preparation, and mapping commands", () => {
    const scriptWorkspace = {
      ...shortWorkspaceRuntimeFixture(),
      id: "script_fixture",
      activeAgentId: "script" as const
    };
    const scriptPrompt = {
      ...prompt,
      workspaceContext: { scriptWorkspace }
    };
    const externalAgentRuntime = {
      provider: "antigravity" as const,
      workId: scriptWorkspace.id,
      cwd: "/placeholder/work",
      home: "/placeholder/home",
      tmp: "/placeholder/tmp",
      sessionsFile: "/placeholder/sessions.json",
      executable: "/placeholder/agy",
      bridgeCommand: "/placeholder/deepwrite",
      bridgeEntry: "/placeholder/bridge.js"
    };
    expect(
      SessionPromptCommandPayloadSchema.safeParse(scriptPrompt).success
    ).toBe(true);
    expect(
      AgentPromptCommandPayloadSchema.safeParse({
        ...scriptPrompt,
        scriptAgentProfile: DEFAULT_SCRIPT_WORKSPACE_AGENT_PROFILES[0],
        externalAgentRuntime
      }).success
    ).toBe(true);
    expect(
      AgentPromptCommandPayloadSchema.safeParse({
        ...scriptPrompt,
        scriptAgentProfile: DEFAULT_SCRIPT_WORKSPACE_AGENT_PROFILES[0],
        externalAgentRuntime: { ...externalAgentRuntime, workId: "book_other" }
      }).success
    ).toBe(false);
    expect(
      CommandEnvelopeSchema.safeParse(
        createEnvelope(
          "antigravity.prepareWork",
          { workId: scriptWorkspace.id, workType: "script" },
          { id: "prepare_script" }
        )
      ).success
    ).toBe(true);
    expect(
      CommandEnvelopeSchema.safeParse(
        createEnvelope(
          "core.antigravity_prepare_work",
          {
            workId: scriptWorkspace.id,
            workType: "script",
            instructions: "Synthetic script prompt",
            rules: "Synthetic rules",
            members: []
          },
          { id: "core_prepare_script" }
        )
      ).success
    ).toBe(true);
  });

  it("accepts WeMedia workspaces for external agent prompts and mapping commands", () => {
    const wemediaWorkspace = {
      id: "wemedia_fixture",
      title: "自媒体专栏",
      genre: "观点评论" as const,
      agentsMd: "",
      existingImagePaths: [],
      activeStageId: "body" as const,
      stages: DEFAULT_WEMEDIA_STAGES.map((stage) => ({
        ...stage,
        enabled: true as const,
        revision: createShortWorkspaceContentRevision(""),
        characterCount: 0
      }))
    };
    const wemediaPrompt = {
      ...prompt,
      workspaceContext: { wemediaWorkspace }
    };
    const externalAgentRuntime = {
      provider: "antigravity" as const,
      workId: wemediaWorkspace.id,
      cwd: "/placeholder/work",
      home: "/placeholder/home",
      tmp: "/placeholder/tmp",
      sessionsFile: "/placeholder/sessions.json",
      executable: "/placeholder/agy",
      bridgeCommand: "/placeholder/deepwrite",
      bridgeEntry: "/placeholder/bridge.js"
    };
    expect(
      SessionPromptCommandPayloadSchema.safeParse(wemediaPrompt).success
    ).toBe(true);
    expect(
      AgentPromptCommandPayloadSchema.safeParse({
        ...wemediaPrompt,
        wemediaAgentProfile: DEFAULT_WEMEDIA_AGENT_PROFILES[0],
        externalAgentRuntime
      }).success
    ).toBe(true);
    expect(
      AgentPromptCommandPayloadSchema.safeParse({
        ...wemediaPrompt,
        wemediaAgentProfile: DEFAULT_WEMEDIA_AGENT_PROFILES[0],
        externalAgentRuntime: { ...externalAgentRuntime, workId: "book_other" }
      }).success
    ).toBe(false);
    expect(
      CommandEnvelopeSchema.safeParse(
        createEnvelope(
          "antigravity.prepareWork",
          { workId: wemediaWorkspace.id, workType: "wemedia" },
          { id: "prepare_wemedia" }
        )
      ).success
    ).toBe(true);
    expect(
      CommandEnvelopeSchema.safeParse(
        createEnvelope(
          "core.antigravity_prepare_work",
          {
            workId: wemediaWorkspace.id,
            workType: "wemedia",
            instructions: "Synthetic wemedia prompt",
            rules: "Synthetic rules",
            members: []
          },
          { id: "core_prepare_wemedia" }
        )
      ).success
    ).toBe(true);
    expect(
      CommandEnvelopeSchema.safeParse(
        createEnvelope(
          "core.official_agent_mapping_sources",
          {
            workId: wemediaWorkspace.id,
            workType: "wemedia",
            instructions: "Synthetic wemedia prompt",
            rules: "Synthetic rules",
            members: []
          },
          { id: "core_official_wemedia" }
        )
      ).success
    ).toBe(true);
  });
});

describe("createAntigravityProcessEnvironment", () => {
  it("overrides stale inherited proxy variables with freshly resolved system proxy and normalizes NO_PROXY on Windows and macOS", () => {
    const proxyUrl = "http://127.0.0.1:7890";
    const winEnv = createAntigravityProcessEnvironment(
      {
        PATH: "C:\\Windows\\System32",
        Https_Proxy: "http://stale.example:8443",
        HTTP_PROXY: "http://stale.example:8080",
        http_proxy: "http://stale.example:8080",
        all_proxy: "socks5h://stale.example:1080",
        No_Proxy: "corp.local, 10.0.0.0/8 "
      },
      "C:\\Temp\\agy",
      true,
      { proxyUrl, useSystemProxy: true }
    );
    expect(winEnv).toEqual({
      PATH: "C:\\Windows\\System32",
      HTTPS_PROXY: proxyUrl,
      https_proxy: proxyUrl,
      HTTP_PROXY: proxyUrl,
      http_proxy: proxyUrl,
      ALL_PROXY: proxyUrl,
      all_proxy: proxyUrl,
      NO_PROXY: "corp.local,10.0.0.0/8,localhost,127.0.0.1,::1",
      no_proxy: "corp.local,10.0.0.0/8,localhost,127.0.0.1,::1",
      TMPDIR: "C:\\Temp\\agy",
      TMP: "C:\\Temp\\agy",
      TEMP: "C:\\Temp\\agy",
      AGY_CLI_DISABLE_AUTO_UPDATE: "true"
    });
    expect(winEnv).not.toHaveProperty("No_Proxy");
    expect(winEnv).not.toHaveProperty("Https_Proxy");

    const macEnv = createAntigravityProcessEnvironment(
      {
        PATH: "/usr/bin",
        HTTPS_PROXY: "http://127.0.0.1:17890",
        https_proxy: "http://127.0.0.1:17890",
        HTTP_PROXY: "http://127.0.0.1:17890",
        ALL_PROXY: "http://127.0.0.1:17890"
      },
      "/tmp/agy",
      false,
      { proxyUrl: "socks5h://127.0.0.1:7891", useSystemProxy: true }
    );
    expect(macEnv).toEqual({
      PATH: "/usr/bin",
      HTTPS_PROXY: "socks5h://127.0.0.1:7891",
      https_proxy: "socks5h://127.0.0.1:7891",
      HTTP_PROXY: "socks5h://127.0.0.1:7891",
      http_proxy: "socks5h://127.0.0.1:7891",
      ALL_PROXY: "socks5h://127.0.0.1:7891",
      all_proxy: "socks5h://127.0.0.1:7891",
      NO_PROXY: "localhost,127.0.0.1,::1",
      no_proxy: "localhost,127.0.0.1,::1",
      TMPDIR: "/tmp/agy",
      AGY_CLI_DISABLE_AUTO_UPDATE: "true"
    });
  });

  it("drops stale inherited proxy variables when useSystemProxy is true but the OS resolved no proxy", () => {
    const env = createAntigravityProcessEnvironment(
      {
        PATH: "/usr/bin",
        HTTPS_PROXY: "http://127.0.0.1:7890",
        http_proxy: "http://127.0.0.1:7890",
        SOCKS_PROXY: "socks5h://127.0.0.1:7891",
        NODE_USE_ENV_PROXY: "1"
      },
      "/tmp/agy",
      false,
      { proxyUrl: "   ", useSystemProxy: true }
    );
    expect(env).toEqual({
      PATH: "/usr/bin",
      TMPDIR: "/tmp/agy",
      AGY_CLI_DISABLE_AUTO_UPDATE: "true",
      NO_PROXY: "localhost,127.0.0.1,::1",
      no_proxy: "localhost,127.0.0.1,::1"
    });
  });

  it("strips inherited proxy variables and skips injection when useSystemProxy is false", () => {
    const env = createAntigravityProcessEnvironment(
      {
        PATH: "/usr/bin",
        HTTP_PROXY: "http://inherited:7890",
        http_proxy: "http://inherited:7890",
        Http_Proxy: "http://inherited:7890",
        HTTPS_PROXY: "http://inherited:7890",
        https_proxy: "http://inherited:7890",
        ALL_PROXY: "socks5h://inherited:7891",
        all_proxy: "socks5h://inherited:7891",
        SOCKS_PROXY: "socks5h://inherited:7891",
        socks_proxy: "socks5h://inherited:7891",
        NODE_USE_ENV_PROXY: "1",
        No_Proxy: "internal.test"
      },
      "/tmp/agy",
      false,
      { proxyUrl: "http://127.0.0.1:9999", useSystemProxy: false }
    );
    expect(env).toEqual({
      PATH: "/usr/bin",
      TMPDIR: "/tmp/agy",
      AGY_CLI_DISABLE_AUTO_UPDATE: "true",
      NO_PROXY: "internal.test,localhost,127.0.0.1,::1",
      no_proxy: "internal.test,localhost,127.0.0.1,::1"
    });
  });
});

it("validates managed account commands and only enables file credentials for an explicit private profile", () => {
  const accepted = (action: string, payload: object) =>
    CommandEnvelopeSchema.safeParse(
      createEnvelope("antigravity.account." + action, payload, {
        id: "account"
      })
    ).success;
  expect(accepted("switch", { id: "system" })).toBe(true);
  expect(accepted("switch", { id: "../outside" })).toBe(false);
  expect(accepted("remove", { id: "system" })).toBe(false);
  expect(
    accepted("remove", { id: "6129d2cb-0c76-4773-809f-beae17a33267" })
  ).toBe(true);
  expect(accepted("import", { refreshToken: "1//example-token" })).toBe(true);
  expect(accepted("import", { refreshToken: "a b" })).toBe(false);
  expect(
    accepted("import", { refreshToken: "1//example-token", home: "outside" })
  ).toBe(false);
  const env = {
    GEMINI_HOME: "inherited",
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1"
  };
  const system = createAntigravityProcessEnvironment(env, "tmp", false);
  expect(system.GEMINI_HOME).toBeUndefined();
  expect(system.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBeUndefined();
  expect(
    createAntigravityProcessEnvironment(env, "tmp", true, {
      isolatedHome: "private"
    })
  ).toMatchObject({
    GEMINI_HOME: "private",
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1"
  });
});
