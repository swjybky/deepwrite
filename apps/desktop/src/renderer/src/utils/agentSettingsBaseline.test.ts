import {
  DEFAULT_SHORT_WORKSPACE_AGENT_SETTINGS,
  ShortWorkspaceAgentSettingsInputSchema,
  WeMediaAgentSettingsInputSchema,
  builtinAgentSystemPrompt
} from "@deepwrite/contracts";
import { describe, expect, it } from "vitest";
import { agentPromptChanges, shortAgentChanges } from "./agentSettingsBaseline";

describe("workspace agent edits", () => {
  it("keeps the original baseline and changes only the prompt or the stage defaults", () => {
    const settings = structuredClone(DEFAULT_SHORT_WORKSPACE_AGENT_SETTINGS);
    settings.defaultPlotStageIds = ["legacy-stage", "outline"];
    const profile = settings.agents[0]!;
    profile.systemPrompt = "Custom instructions";
    profile.readAccess = { material: [], skill: ["style"] };
    profile.welcomeShortcuts = ["a", "b", "c"];
    const prompt = ShortWorkspaceAgentSettingsInputSchema.parse(
      shortAgentChanges(settings, { systemPrompt: "New prompt" })
    );
    const stages = ShortWorkspaceAgentSettingsInputSchema.parse(
      shortAgentChanges(settings, { defaultPlotStageIds: ["plot_design"] })
    );

    expect(prompt.defaultPlotStageIds).toEqual(settings.defaultPlotStageIds);
    expect(prompt.baseDefaultPlotStageIds).toEqual(
      settings.defaultPlotStageIds
    );
    expect(prompt.agents[0]).toEqual({
      id: profile.id,
      systemPrompt: "New prompt",
      welcomeShortcuts: profile.welcomeShortcuts,
      readAccess: profile.readAccess
    });
    expect(stages.agents).toEqual(stages.baseAgents);
    expect(stages.agents).toEqual(prompt.baseAgents);
    expect(stages.agents[0]?.systemPrompt).toBe("Custom instructions");
    expect(stages.baseDefaultPlotStageIds).toEqual(
      settings.defaultPlotStageIds
    );
    expect(stages.defaultPlotStageIds).toEqual(["plot_design"]);
  });

  it("can restore a prompt without resetting hidden legacy preferences", () => {
    const defaultPrompt = builtinAgentSystemPrompt("wemedia", "zh-CN");
    const legacy = {
      modelMode: "custom" as const,
      modelId: "removed-model",
      thinkingLevel: "off" as const,
      temperature: 0.7,
      welcomeShortcuts: ["one", "two", "three"] as [string, string, string]
    };
    const input = WeMediaAgentSettingsInputSchema.parse({
      workspaceType: "wemedia",
      ...agentPromptChanges(
        [
          {
            id: "wemedia",
            label: "Lead",
            description: "",
            ...legacy,
            systemPrompt: "Custom"
          }
        ],
        defaultPrompt
      )
    });
    expect(input.baseAgents).toEqual([
      { id: "wemedia", systemPrompt: "Custom", ...legacy }
    ]);
    expect(input.agents).toEqual([
      { id: "wemedia", systemPrompt: defaultPrompt, ...legacy }
    ]);
  });
});
