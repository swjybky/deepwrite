import {
  DEFAULT_LONG_AGENT_TEAM_SETTINGS,
  DwPresetSchema,
  type LongAgentTeamSettings
} from "@deepwrite/contracts";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it } from "vitest";
import LongAgentTeamSettingsPanel from "./LongAgentTeamSettingsPanel.vue";
import { SUBAGENT_AGENT_MODE_LABELS } from "./agentTeamSettingsMeta";

describe("AgentTeamSettingsPanel", () => {
  it("labels all three run modes distinctly", () => {
    const labels = Object.values(SUBAGENT_AGENT_MODE_LABELS);
    expect(Object.keys(SUBAGENT_AGENT_MODE_LABELS)).toEqual([
      "standard",
      "pure-read",
      "pure-bare"
    ]);
    expect(new Set(labels).size).toBe(3);
    expect(
      labels.every((label) => label && !label.startsWith("agentMode"))
    ).toBe(true);
  });

  it("hides mutating controls while keeping subagent inspection in readOnly mode", async () => {
    const baseProps = {
      settings: structuredClone(DEFAULT_LONG_AGENT_TEAM_SETTINGS),
      models: [],
      skills: [],
      preferredModelId: null,
      loading: false,
      saving: false,
      loadError: null,
      runtimeAvailable: false,
      authoringGenerating: false,
      authoringDraft: null,
      authoringStatusText: null,
      authoringError: null
    };

    const editableHtml = await renderToString(
      createSSRApp(LongAgentTeamSettingsPanel, {
        ...baseProps,
        readOnly: false
      })
    );
    expect(editableHtml).toContain("保存智能体团队");
    expect(editableHtml).toContain("新增子智能体");
    expect(editableHtml).toContain("从技能库加载");
    expect(editableHtml).toContain("章节写手");

    const readOnlyHtml = await renderToString(
      createSSRApp(LongAgentTeamSettingsPanel, {
        ...baseProps,
        readOnly: true
      })
    );
    expect(readOnlyHtml).not.toContain("保存智能体团队");
    expect(readOnlyHtml).not.toContain("新增子智能体");
    expect(readOnlyHtml).not.toContain("从技能库加载");
    expect(readOnlyHtml).toContain("章节写手");
    expect(readOnlyHtml).toContain("连续性记录员");
  });

  it("labels a DW preset member and notes that it does not run while the flag is off", async () => {
    const preset = DwPresetSchema.parse({
      format: "deepwrite.dw-preset",
      schemaVersion: 1,
      id: "lantern-keeper",
      name: "灯塔掌世者",
      description: "",
      version: 1,
      persona: { name: "守灯人", prompt: "我守着这座城。", dialogue: [] },
      groups: [],
      modes: [
        {
          id: "plot",
          name: "推演",
          instruction: "",
          requiredInputs: [],
          selection: {}
        }
      ]
    });
    const settings: LongAgentTeamSettings = structuredClone(
      DEFAULT_LONG_AGENT_TEAM_SETTINGS
    );
    settings.teams[0]!.subagents.push({
      id: "keeper",
      name: "灯塔成员",
      description: "组织世界",
      systemPrompt: "DW 预设成员",
      enabled: true,
      agentMode: "pure-bare",
      modelMode: "inherit",
      dwPreset: {
        preset,
        hash: "0".repeat(64),
        defaultMode: "plot",
        variantOverrides: {}
      }
    });
    const html = await renderToString(
      createSSRApp(LongAgentTeamSettingsPanel, {
        settings,
        models: [],
        skills: [],
        preferredModelId: null,
        loading: false,
        saving: false,
        loadError: null,
        runtimeAvailable: true,
        authoringGenerating: false,
        authoringDraft: null,
        authoringStatusText: null,
        authoringError: null,
        readOnly: false
      })
    );
    expect(html).toContain("DW 预设 · 守灯人 · 推演 · 无工具");
    expect(html).toContain("实验性功能未开启，暂不参与运行");
    expect(html).not.toContain("按预设添加");
  });

  it("shows mode count on the card badge when a DW preset has multiple modes", async () => {
    const preset = DwPresetSchema.parse({
      format: "deepwrite.dw-preset",
      schemaVersion: 1,
      id: "lantern-keeper-multi",
      name: "灯塔掌世者",
      description: "",
      version: 2,
      persona: { name: "守灯人", prompt: "我守着这座城。", dialogue: [] },
      groups: [],
      modes: [
        {
          id: "plot",
          name: "推演剧情",
          instruction: "",
          requiredInputs: [],
          selection: {}
        },
        {
          id: "write",
          name: "写正文",
          instruction: "",
          requiredInputs: [],
          selection: {}
        }
      ]
    });
    const settings: LongAgentTeamSettings = structuredClone(
      DEFAULT_LONG_AGENT_TEAM_SETTINGS
    );
    settings.teams[0]!.subagents.push({
      id: "keeper-multi",
      name: "灯塔全搭配成员",
      description: "自动选择搭配",
      systemPrompt: "DW 预设成员",
      enabled: true,
      agentMode: "pure-bare",
      modelMode: "inherit",
      dwPreset: {
        preset,
        hash: "0".repeat(64),
        defaultMode: "plot",
        variantOverrides: {}
      }
    });
    const html = await renderToString(
      createSSRApp(LongAgentTeamSettingsPanel, {
        settings,
        models: [],
        skills: [],
        preferredModelId: null,
        loading: false,
        saving: false,
        loadError: null,
        runtimeAvailable: true,
        authoringGenerating: false,
        authoringDraft: null,
        authoringStatusText: null,
        authoringError: null,
        readOnly: false
      })
    );
    expect(html).toContain("DW 预设 · 守灯人 · 2 套搭配 · 无工具");
    expect(html).toContain("包含搭配：推演剧情（默认）、写正文");
  });
});
