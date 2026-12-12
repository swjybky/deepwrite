import { describe, expect, it } from "vitest";
import {
  DwPresetSchema,
  DEFAULT_AGENT_TEAM_SETTINGS,
  WorkspaceAgentTeamSettingsInputSchema,
  createDwPresetMember,
  createDwPresetSubagent,
  hashDwPreset,
  updateDwPresetMember,
  type DwPreset
} from "@deepwrite/contracts/renderer";
import {
  diffDwPresets,
  groupDwPresetModes,
  hasNewerDwPreset,
  toggleDwPresetModes
} from "./dwPresetMember";

function preset(overrides: Partial<DwPreset> = {}): DwPreset {
  return DwPresetSchema.parse({
    format: "deepwrite.dw-preset",
    schemaVersion: 1,
    id: "lantern-keeper",
    name: "灯塔掌世者",
    description: "",
    version: 1,
    persona: { name: "守灯人", prompt: "我守着这座城。", dialogue: [] },
    groups: [
      {
        id: "style",
        name: "文笔",
        variants: [
          { id: "plain", name: "白描", content: "短句。" },
          { id: "lush", name: "繁复", content: "长句。" }
        ]
      },
      {
        id: "tone",
        name: "基调",
        variants: [{ id: "dark", name: "阴郁", content: "压抑。" }]
      }
    ],
    modes: [
      {
        id: "plot",
        name: "推演",
        instruction: "",
        requiredInputs: [],
        selection: { style: "plain" }
      },
      {
        id: "draft",
        name: "落笔",
        instruction: "",
        requiredInputs: [],
        selection: { style: "lush" }
      }
    ],
    ...overrides
  });
}

describe("dwPresetMember", () => {
  it("compares the frozen version with the library's", () => {
    const member = createDwPresetMember(preset());
    expect(hasNewerDwPreset(member, 2)).toBe(true);
    expect(hasNewerDwPreset(member, 1)).toBe(false);
    expect(hasNewerDwPreset(member, undefined)).toBe(false);
  });

  it("builds a pure-bare member that passes the team schema", () => {
    const member = createDwPresetSubagent({
      id: "keeper",
      name: " 灯塔 ",
      description: "守住世界规则",
      preset: preset(),
      defaultMode: "draft",
      variantOverrides: { tone: null },
      model: { modelMode: "inherit", thinkingLevel: "high" }
    });
    expect(member).toMatchObject({
      name: "灯塔",
      agentMode: "pure-bare",
      modelMode: "inherit"
    });
    expect(member).not.toHaveProperty("thinkingLevel");
    const settings = structuredClone(DEFAULT_AGENT_TEAM_SETTINGS);
    settings.teams[0]!.subagents.push(member);
    expect(
      WorkspaceAgentTeamSettingsInputSchema.safeParse(settings).success
    ).toBe(true);
  });

  it("updates to the latest preset and recomputes the hash", () => {
    const member = createDwPresetMember(preset());
    member.variantOverrides = { style: "lush" };
    const latest = preset({ version: 2, name: "灯塔掌世者二" });
    const result = updateDwPresetMember(member, latest);
    expect(result.member.preset.version).toBe(2);
    expect(result.member.hash).toBe(hashDwPreset(latest));
    expect(result.member.variantOverrides).toEqual({ style: "lush" });
    expect(result.defaultModeReset).toBe(false);
    expect(result.droppedOverrides).toEqual([]);
  });

  it("drops overrides and the default mode the new version no longer has", () => {
    const member = createDwPresetMember(preset(), "draft");
    member.variantOverrides = { style: "lush", tone: "dark", gone: null };
    const latest = preset({
      version: 2,
      groups: preset()
        .groups.slice(0, 1)
        .map((group) => ({
          ...group,
          variants: group.variants.filter(({ id }) => id !== "lush")
        })),
      modes: preset().modes.slice(0, 1)
    });
    const result = updateDwPresetMember(member, latest);
    expect(result.defaultModeReset).toBe(true);
    expect(result.member.defaultMode).toBe("plot");
    expect(result.member.variantOverrides).toEqual({});
    expect(result.droppedOverrides).toEqual(["文笔", "基调", "gone"]);
  });

  it("keeps enabled modes the new version still has and does not enable new ones", () => {
    const three = preset({
      modes: [
        ...preset().modes,
        {
          id: "polish",
          name: "润色",
          instruction: "",
          requiredInputs: [],
          selection: {}
        }
      ]
    });
    const member = createDwPresetMember(three, "draft", ["draft", "polish"]);
    const latest = preset({
      version: 2,
      modes: [
        ...preset().modes,
        {
          id: "outline",
          name: "细纲",
          instruction: "",
          requiredInputs: [],
          selection: {}
        }
      ]
    });
    const result = updateDwPresetMember(member, latest);
    expect(result.member.enabledModes).toEqual(["draft"]);
    expect(result.member.defaultMode).toBe("draft");
    expect(result.droppedModes).toEqual(["润色"]);
  });

  it("falls back to every mode when none of the enabled modes survive", () => {
    const member = createDwPresetMember(preset(), "draft", ["draft"]);
    const result = updateDwPresetMember(
      member,
      preset({ version: 2, modes: preset().modes.slice(0, 1) })
    );
    expect(result.member.enabledModes).toBeUndefined();
    expect(result.member.defaultMode).toBe("plot");
    expect(result.defaultModeReset).toBe(true);
    expect(result.droppedModes).toEqual(["落笔"]);
  });

  it("groups modes by the prefix before a dash", () => {
    const mode = (id: string, name: string) => ({
      id,
      name,
      instruction: "",
      requiredInputs: [],
      selection: {}
    });
    const groups = groupDwPresetModes([
      mode("a", "种田文-正文"),
      mode("b", "修仙文 - 正文"),
      mode("c", "润色"),
      mode("d", "种田文－细纲"),
      mode("e", "-无前缀")
    ]);
    expect(
      groups.map((group) => [group.prefix, group.modes.map(({ id }) => id)])
    ).toEqual([
      ["种田文", ["a", "d"]],
      ["修仙文", ["b"]],
      [null, ["c", "e"]]
    ]);
  });

  it("toggles modes, moves the default and never empties the list", () => {
    const value = preset();
    expect(
      toggleDwPresetModes(value, { defaultMode: "plot" }, ["plot"], false)
    ).toEqual({ enabledModes: ["draft"], defaultMode: "draft" });
    expect(
      toggleDwPresetModes(
        value,
        { enabledModes: ["draft"], defaultMode: "draft" },
        ["plot"],
        true
      )
    ).toEqual({ enabledModes: ["plot", "draft"], defaultMode: "draft" });
    expect(
      toggleDwPresetModes(
        value,
        { enabledModes: ["draft"], defaultMode: "draft" },
        ["draft"],
        false
      )
    ).toEqual({ enabledModes: ["draft"], defaultMode: "draft" });
  });

  it("lists changed groups, variants, modes and the persona by name", () => {
    const before = preset();
    const after = preset({
      persona: { name: "守灯人", prompt: "我换了说法。", dialogue: [] },
      groups: [
        {
          id: "style",
          name: "文笔",
          variants: [
            { id: "plain", name: "白描", content: "更短的句子。" },
            { id: "crisp", name: "利落", content: "干脆。" }
          ]
        },
        { id: "pov", name: "视角", variants: [] }
      ],
      modes: [before.modes[0]!]
    });
    expect(diffDwPresets(before, after)).toEqual({
      personaChanged: true,
      items: [
        { kind: "group", change: "added", label: "视角" },
        { kind: "group", change: "removed", label: "基调" },
        { kind: "variant", change: "changed", label: "文笔 / 白描" },
        { kind: "variant", change: "added", label: "文笔 / 利落" },
        { kind: "variant", change: "removed", label: "文笔 / 繁复" },
        { kind: "mode", change: "removed", label: "落笔" }
      ]
    });
    expect(diffDwPresets(before, before)).toEqual({
      personaChanged: false,
      items: []
    });
  });
});
