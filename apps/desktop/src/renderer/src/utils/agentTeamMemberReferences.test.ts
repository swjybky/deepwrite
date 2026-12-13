import { describe, expect, it } from "vitest";
import {
  AgentTeamCatalogSnapshotSchema,
  DEFAULT_LONG_AGENT_TEAM_SETTINGS,
  DEFAULT_AGENT_TEAM_SETTINGS,
  createBlankDwPreset,
  createDwPresetSubagent,
  type AgentTeamCatalogSnapshot
} from "@deepwrite/contracts";
import { agentTeamMemberReferences } from "./agentTeamMemberReferences";

const members = [
  {
    id: "style_polisher",
    name: "文风润色师",
    description: "统一文风。\n  只润色，不改情节。",
    systemPrompt: "按作者文风润色。",
    enabled: true,
    agentMode: "standard" as const,
    modelMode: "inherit" as const
  },
  {
    id: "retired",
    name: "停用成员",
    description: "不应出现。",
    systemPrompt: "不要运行。",
    enabled: false,
    agentMode: "standard" as const,
    modelMode: "inherit" as const
  }
];

function shortCatalog(enabled: boolean): AgentTeamCatalogSnapshot {
  const settings = structuredClone(DEFAULT_AGENT_TEAM_SETTINGS);
  settings.teams[0]!.subagents = members;
  return AgentTeamCatalogSnapshotSchema.parse({
    enabledTeamIds: enabled ? { short: "team-short" } : {},
    teams: [
      { id: "team-short", name: "短篇团队", workspaceType: "short", settings }
    ]
  });
}

describe("agent team member references", () => {
  it("lists the global default's enabled members when no team is bound", () => {
    expect(
      agentTeamMemberReferences(shortCatalog(true), "short", "short")
    ).toEqual([
      {
        id: "style_polisher",
        label: "文风润色师",
        detail: "统一文风。 只润色，不改情节。",
        teamName: "短篇团队"
      }
    ]);
  });

  it.each([true, false])(
    "uses binding order and merged names regardless of the global default (%s)",
    (enabled) => {
      const catalog = shortCatalog(enabled);
      const second = structuredClone(catalog.teams[0]!);
      second.name = "复审组";
      second.id = "second";
      second.settings.teams[0]!.subagents[0]!.description = "复审";
      catalog.teams.push(second);
      catalog.bookBindings = { book: ["second", "team-short"] };
      expect(
        agentTeamMemberReferences(catalog, "short", "short", "book")
      ).toMatchObject([
        { teamName: "复审组", id: "style_polisher", label: "文风润色师" },
        {
          teamName: "短篇团队",
          id: "style_polisher-2",
          label: "文风润色师（短篇团队）"
        }
      ]);
    }
  );

  it("shows an identical member in both groups with the same callable identity", () => {
    const catalog = shortCatalog(false);
    catalog.teams.push({ ...catalog.teams[0]!, id: "copy", name: "副本" });
    catalog.bookBindings = { book: ["team-short", "copy"] };
    expect(
      agentTeamMemberReferences(catalog, "short", "short", "book")
    ).toMatchObject([
      { teamName: "短篇团队", id: "style_polisher", label: "文风润色师" },
      { teamName: "副本", id: "style_polisher", label: "文风润色师" }
    ]);
  });

  it("skips unavailable presets after resolving names just like the runtime", () => {
    const catalog = shortCatalog(true);
    const other = structuredClone(catalog.teams[0]!);
    other.id = "preset";
    other.name = "预设组";
    other.settings.teams[0]!.subagents = [
      createDwPresetSubagent({
        id: "style_polisher",
        name: "文风润色师",
        description: "预设润色",
        preset: createBlankDwPreset({ id: "demo", name: "示例" }),
        defaultMode: "default",
        variantOverrides: {},
        model: { modelMode: "inherit" }
      })
    ];
    catalog.teams.push(other);
    catalog.bookBindings = { book: ["preset", "team-short"] };
    expect(
      agentTeamMemberReferences(catalog, "short", "short", "book", false)
    ).toMatchObject([
      {
        teamName: "短篇团队",
        id: "style_polisher-2",
        label: "文风润色师（短篇团队）"
      }
    ]);
  });

  it("is empty without a bound team, for another parent agent, or without a catalog", () => {
    expect(
      agentTeamMemberReferences(shortCatalog(false), "short", "short")
    ).toEqual([]);
    expect(
      agentTeamMemberReferences(shortCatalog(true), "short", "other")
    ).toEqual([]);
    expect(
      agentTeamMemberReferences(shortCatalog(true), "long", "short")
    ).toEqual([]);
    expect(agentTeamMemberReferences(null, "short", "short")).toEqual([]);
  });

  it("reads long teams through the same lookup", () => {
    const settings = structuredClone(DEFAULT_LONG_AGENT_TEAM_SETTINGS);
    const parentAgentId = settings.teams[0]!.parentAgentId;
    settings.teams[0]!.subagents = members;
    const catalog = AgentTeamCatalogSnapshotSchema.parse({
      enabledTeamIds: { long: "team-long" },
      teams: [
        { id: "team-long", name: "长篇团队", workspaceType: "long", settings }
      ]
    });
    expect(
      agentTeamMemberReferences(catalog, "long", parentAgentId).map(
        (option) => option.id
      )
    ).toEqual(["style_polisher"]);
  });
});
