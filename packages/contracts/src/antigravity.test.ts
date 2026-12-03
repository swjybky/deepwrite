import { describe, expect, it } from "vitest";
import {
  AntigravityStatusSchema,
  AntigravitySetupStateSchema
} from "./antigravity";
import { createEnvelope } from "./envelope";
import { CommandEnvelopeSchema, SystemEventEnvelopeSchema } from "./system";
import {
  AgentPromptCommandPayloadSchema,
  SessionPromptCommandPayloadSchema
} from "./session/commands";
import { shortWorkspaceRuntimeFixture } from "./index.test-support";
import { DEFAULT_SCRIPT_WORKSPACE_AGENT_PROFILES } from "./script-agent-settings";
import { DEFAULT_SHORT_WORKSPACE_AGENT_PROFILES } from "./workspace";
import { DEFAULT_LONG_AGENT_PROFILES } from "./long-workspace";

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
});
