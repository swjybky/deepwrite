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
import { DEFAULT_SHORT_WORKSPACE_AGENT_PROFILES } from "./workspace";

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
  it("accepts only Antigravity in a short-story workspace", () => {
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

  it("requires the trusted utility launch metadata to belong to the same work", () => {
    const internalPrompt = {
      ...prompt,
      agentProfile: DEFAULT_SHORT_WORKSPACE_AGENT_PROFILES[0]
    };
    const antigravityRuntime = {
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
        antigravityRuntime
      }).success
    ).toBe(true);
    expect(
      AgentPromptCommandPayloadSchema.safeParse({
        ...internalPrompt,
        antigravityRuntime: { ...antigravityRuntime, workId: "book_other" }
      }).success
    ).toBe(false);
  });
});
