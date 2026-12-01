import { describe, expect, it } from "vitest";
import {
  DwPresetSchema,
  createDwPresetMember,
  dwPresetMemberSystemPrompt,
  DEFAULT_AGENT_TEAM_SETTINGS,
  type AgentTeamProfile
} from "@deepwrite/contracts";
import {
  AGENT_TEAM_PACKAGE_MAX_BYTES,
  createAgentTeamPackage,
  readAgentTeamPackage
} from "./agent-team-package-archive";

function team(): AgentTeamProfile {
  const settings = structuredClone(DEFAULT_AGENT_TEAM_SETTINGS);
  settings.teams[0]!.subagents.push({
    id: "reviewer",
    name: "审阅智能体",
    description: "检查成稿",
    systemPrompt: "完整检查成稿。",
    enabled: true,
    agentMode: "standard",
    modelMode: "inherit"
  });
  return {
    id: "team_package_source",
    name: "雨夜审稿团队",
    workspaceType: "short",
    settings
  };
}

function presetTeam(): AgentTeamProfile {
  const preset = DwPresetSchema.parse({
    format: "deepwrite.dw-preset",
    schemaVersion: 1,
    id: "lantern-keeper",
    name: "灯塔掌世者",
    description: "",
    version: 2,
    persona: { name: "守灯人", prompt: "我守着这座城。", dialogue: [] },
    groups: [
      {
        id: "style",
        name: "文笔",
        variants: Array.from({ length: 12 }, (_, index) => ({
          id: `v${index}`,
          name: `版本${index}`,
          content: "灯".repeat(10_000)
        }))
      }
    ],
    modes: [
      {
        id: "plot",
        name: "推演",
        instruction: "",
        requiredInputs: [],
        selection: { style: "v0" }
      }
    ]
  });
  const source = team();
  source.settings.teams[0]!.subagents.push({
    id: "keeper",
    name: "灯塔掌世者",
    description: "组织世界",
    systemPrompt: dwPresetMemberSystemPrompt(preset),
    enabled: true,
    agentMode: "pure-bare",
    modelMode: "inherit",
    dwPreset: {
      ...createDwPresetMember(preset),
      variantOverrides: { style: "v0" }
    }
  });
  return source;
}

describe("agent team package archive", () => {
  it("round-trips the complete versioned team manifest", () => {
    const source = team();
    const archive = createAgentTeamPackage(
      source,
      new Date("2026-08-27T08:00:00.000Z")
    );

    expect(archive.readUInt32LE(0)).toBe(0x04034b50);
    expect(readAgentTeamPackage(archive)).toEqual(source);
  });

  it("carries a frozen DW preset copy through export and import unchanged", () => {
    const source = presetTeam();
    const member = source.settings.teams[0]!.subagents.at(-1)!;
    expect(Buffer.byteLength(JSON.stringify(member.dwPreset))).toBeGreaterThan(
      300_000
    );
    const restored = readAgentTeamPackage(createAgentTeamPackage(source));
    const restoredMember = restored.settings.teams[0]!.subagents.at(-1)!;
    expect(restoredMember.dwPreset).toEqual(member.dwPreset);
    expect(restoredMember.dwPreset?.hash).toBe(member.dwPreset?.hash);
  });

  it("rejects corrupted and oversized uploads", () => {
    const corrupted = createAgentTeamPackage(team());
    const nameLength = corrupted.readUInt16LE(26);
    const dataOffset = 30 + nameLength;
    corrupted[dataOffset] = (corrupted[dataOffset] ?? 0) ^ 0xff;

    expect(() => readAgentTeamPackage(corrupted)).toThrow();
    expect(() =>
      readAgentTeamPackage(Buffer.alloc(AGENT_TEAM_PACKAGE_MAX_BYTES + 1))
    ).toThrow("5 MB");
  });
});
