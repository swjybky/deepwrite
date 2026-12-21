import { describe, expect, it } from "vitest";
import {
  AgentTeamSettingsSchema,
  DEFAULT_AGENT_TEAM_SETTINGS,
  DEFAULT_WEMEDIA_AGENT_TEAM_SETTINGS,
  DwPresetSchema,
  ShortAgentSubagentDefinitionSchema,
  WeMediaAgentTeamSettingsSchema,
  createDwPresetMember,
  dwPresetMemberSystemPrompt,
  hashDwPreset,
  supportsDwPresetMembers,
  type AgentTeamWorkspaceType,
  type DwPreset
} from "./index";

function preset(): DwPreset {
  return DwPresetSchema.parse({
    format: "deepwrite.dw-preset",
    schemaVersion: 1,
    id: "cold-world-keeper",
    name: "冷面掌世者",
    description: "世界规则优先",
    version: 3,
    persona: { name: "掌世者", prompt: "我运转这个世界。", dialogue: [] },
    groups: [
      {
        id: "style",
        name: "文笔",
        variants: [
          { id: "plain", name: "冷白描", content: "短句。" },
          { id: "warm", name: "暖", content: "长句。" }
        ]
      }
    ],
    modes: [
      {
        id: "plot",
        name: "推演剧情",
        instruction: "",
        requiredInputs: [],
        selection: { style: "plain" }
      }
    ]
  });
}

function presetMember(overrides: Record<string, unknown> = {}) {
  const value = preset();
  return {
    id: "keeper",
    name: "冷面掌世者",
    description: "世界规则优先",
    systemPrompt: dwPresetMemberSystemPrompt(value),
    enabled: true,
    agentMode: "pure-bare",
    modelMode: "inherit",
    dwPreset: createDwPresetMember(value),
    ...overrides
  };
}

describe("DW preset team member", () => {
  it("supports preset members on every team type except academic", () => {
    const expected: Record<AgentTeamWorkspaceType, boolean> = {
      short: true,
      script: true,
      long: true,
      wemedia: true,
      mystery: true,
      academic: false
    };
    for (const [workspaceType, supported] of Object.entries(expected))
      expect(
        supportsDwPresetMembers(workspaceType as AgentTeamWorkspaceType)
      ).toBe(supported);
  });

  it("hashes the key-sorted JSON with SHA-256, whatever the key order", () => {
    const value = preset();
    const reordered = JSON.parse(
      JSON.stringify(Object.fromEntries(Object.entries(value).reverse()))
    ) as DwPreset;
    expect(hashDwPreset(reordered)).toBe(hashDwPreset(value));
    expect(hashDwPreset({ ...value, version: 4 })).not.toBe(
      hashDwPreset(value)
    );
    expect(hashDwPreset({ b: [1, 2], a: "测试" } as unknown as DwPreset)).toBe(
      "08833344d000ddbaf94a048f982ec772ab21d66aaa34452735530b318035eacd"
    );
    expect(
      hashDwPreset({ text: "x".repeat(100_000) } as unknown as DwPreset)
    ).toBe("050cf80c0700cc4d1441a2227a4956454145dbb847ab75e8670137b8eaeacce6");
  });

  it("accepts a pure-bare member with a valid frozen copy", () => {
    const parsed = ShortAgentSubagentDefinitionSchema.parse(
      presetMember({
        dwPreset: {
          ...createDwPresetMember(preset()),
          variantOverrides: { style: "warm" }
        }
      })
    );
    expect(parsed.dwPreset?.defaultMode).toBe("plot");
    expect(parsed.dwPreset?.variantOverrides).toEqual({ style: "warm" });
  });

  it("rejects a preset member that is not pure-bare", () => {
    for (const agentMode of ["standard", "pure-read"])
      expect(
        ShortAgentSubagentDefinitionSchema.safeParse(
          presetMember({ agentMode })
        ).success
      ).toBe(false);
  });

  it("rejects references the frozen copy does not contain", () => {
    const base = createDwPresetMember(preset());
    for (const dwPreset of [
      { ...base, defaultMode: "missing" },
      { ...base, variantOverrides: { missing: null } },
      { ...base, variantOverrides: { style: "missing" } },
      { ...base, hash: "not-a-hash" },
      { ...base, enabledModes: [] },
      { ...base, enabledModes: ["missing"] },
      { ...base, enabledModes: ["plot", "plot"] }
    ])
      expect(
        ShortAgentSubagentDefinitionSchema.safeParse(presetMember({ dwPreset }))
          .success
      ).toBe(false);
  });

  it("still accepts members without a preset and keeps the preset through team settings", () => {
    const plain = {
      id: "plain",
      name: "审稿员",
      description: "检查稿件",
      systemPrompt: "检查完整稿件。",
      enabled: true,
      modelMode: "inherit"
    };
    expect(ShortAgentSubagentDefinitionSchema.parse(plain).dwPreset).toBe(
      undefined
    );
    const settings = structuredClone(DEFAULT_AGENT_TEAM_SETTINGS);
    settings.teams[0]!.subagents.push(
      ShortAgentSubagentDefinitionSchema.parse(presetMember())
    );
    expect(
      AgentTeamSettingsSchema.parse(settings).teams[0]!.subagents[0]!.dwPreset
        ?.preset.id
    ).toBe("cold-world-keeper");
    const wemedia = structuredClone(DEFAULT_WEMEDIA_AGENT_TEAM_SETTINGS);
    wemedia.teams[0]!.subagents.push(
      ShortAgentSubagentDefinitionSchema.parse(presetMember())
    );
    expect(
      WeMediaAgentTeamSettingsSchema.parse(wemedia).teams[0]!.subagents.at(-1)!
        .dwPreset?.preset.id
    ).toBe("cold-world-keeper");
  });
});
