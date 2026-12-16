import type {
  CatalogSnapshot,
  LongBookAnalysisPreset,
  ModelConfig
} from "@deepwrite/contracts/renderer";
import { describe, expect, it } from "vitest";
import {
  analysisLibraryOption,
  analysisOutputTypeLabel,
  analysisThinkingOptions,
  compatibleAnalysisLibraries
} from "./task-options";

const plotPreset = {
  id: "plot-structure",
  name: "剧情结构",
  description: "拆解剧情结构。",
  systemPrompt: "依据章节证据提炼剧情结构。",
  output: {
    domain: "material",
    kind: "plot",
    stageId: "pacing"
  }
} as const satisfies LongBookAnalysisPreset;

const stylePreset = {
  id: "style",
  name: "文风",
  description: "提炼文风写法。",
  systemPrompt: "依据章节证据提炼文风。",
  output: {
    domain: "skill",
    kind: "style",
    stageId: "expert_section_writer"
  }
} as const satisfies LongBookAnalysisPreset;

const snapshot = {
  materials: [
    { id: "plot-library", title: "剧情库", materialKind: "plot" },
    { id: "mixed-library", title: "综合库", materialKind: "mixed" },
    { id: "character-library", title: "人物库", materialKind: "character" },
    {
      id: "literature-library",
      title: "文献素材库",
      materialKind: "other",
      customTag: "文献"
    },
    {
      id: "builtin-plot-library",
      title: "基础长篇·剧情推动设计素材库",
      materialKind: "plot",
      isBuiltin: true
    },
    {
      id: "unbound-material-library",
      title: "未绑定素材",
      materialKind: "other",
      isUnbound: true
    }
  ],
  skills: [
    { id: "style-skill", title: "文风技能库", skillKind: "style" },
    { id: "general-skill", title: "通用技能库", skillKind: "general" },
    {
      id: "argument-skill",
      title: "论证技能库",
      skillKind: "other",
      customTag: "论证"
    },
    {
      id: "builtin-skill",
      title: "基础长篇团队操作技能库",
      skillKind: "general",
      isBuiltin: true
    },
    {
      id: "unbound-skill",
      title: "未绑定技能",
      skillKind: "general",
      isUnbound: true
    }
  ]
} as unknown as CatalogSnapshot;

describe("long-book analysis task options", () => {
  it("offers all writable material libraries regardless of tag/kind while excluding built-ins and unbound containers", () => {
    const libraries = compatibleAnalysisLibraries(plotPreset, snapshot);
    expect(libraries.map((library) => library.id)).toEqual([
      "plot-library",
      "mixed-library",
      "character-library",
      "literature-library"
    ]);
    expect(libraries.map(analysisLibraryOption)).toEqual([
      { value: "plot-library", label: "剧情库", description: "剧情" },
      { value: "mixed-library", label: "综合库", description: "综合" },
      { value: "character-library", label: "人物库", description: "人设" },
      { value: "literature-library", label: "文献素材库", description: "文献" }
    ]);
    expect(analysisOutputTypeLabel(plotPreset)).toBe("剧情设计");
  });

  it("offers all writable skill libraries regardless of tag/kind while excluding built-ins and unbound containers", () => {
    const libraries = compatibleAnalysisLibraries(stylePreset, snapshot);
    expect(libraries.map((library) => library.id)).toEqual([
      "style-skill",
      "general-skill",
      "argument-skill"
    ]);
    expect(libraries.map(analysisLibraryOption)).toEqual([
      { value: "style-skill", label: "文风技能库", description: "文风" },
      { value: "general-skill", label: "通用技能库", description: "通用" },
      { value: "argument-skill", label: "论证技能库", description: "论证" }
    ]);
    expect(analysisOutputTypeLabel(stylePreset)).toBe("分节写手技能");
  });

  it.each([true, false])(
    "offers the configured options when reasoning is %s",
    (reasoning) => {
      const model = {
        reasoning,
        thinkingLevelOptions: ["low", "high", "custom-effort"]
      } as ModelConfig;
      expect(analysisThinkingOptions(model)).toEqual([
        { value: "off", label: "关闭" },
        { value: "low", label: "较低" },
        { value: "high", label: "深度" },
        { value: "custom-effort", label: "custom-effort" }
      ]);
    }
  );
});
