import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createBlankDwPreset,
  type AgentUserInputRequestedPayload,
  type DwPreset,
  type DwPresetChangeReview
} from "@deepwrite/contracts";
import AgentUserInputCard from "./AgentUserInputCard.vue";
import DwPresetChangeReviewComponent from "./DwPresetChangeReview.vue";

function presetFixture(): DwPreset {
  const base = createBlankDwPreset({
    id: "preset_demo",
    name: "古风权谋",
    description: "旧说明",
    personaName: "太史令"
  });
  base.persona.prompt = "记录朝堂脉络。";
  base.persona.dialogue = [
    { speaker: "user", text: "今夜起草" },
    { speaker: "persona", text: "已备笔墨。" }
  ];
  base.groups[0]!.variants.push({
    id: "v-1",
    name: "严苛因果",
    content: "朝臣各有利益诉求。"
  });
  base.modes[0]!.selection = { world: "v-1" };
  base.modes[0]!.instruction = "交付一章正史体。";
  base.samples = [
    {
      name: "金殿试运行",
      rules: "朝会制度",
      characters: "丞相",
      entries: "",
      state: "",
      previous: "",
      task: "写弹劾"
    }
  ];
  return base;
}

describe("DwPresetChangeReview", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders info, persona, group/variant, mode, and sample diffs cleanly", async () => {
    const before = presetFixture();
    const after = structuredClone(before);
    after.name = "朝堂权谋";
    after.description = "新说明";
    after.persona.name = "御史中丞";
    after.persona.prompt = "严审朝堂各方动机与代价。";
    after.persona.dialogue = [
      { speaker: "user", text: "今夜起草" },
      { speaker: "persona", text: "谨遵台规。" }
    ];
    const styleGroup = after.groups.find((g) => g.id === "style")!;
    const worldGroup = after.groups.find((g) => g.id === "world")!;
    after.groups = [
      styleGroup,
      worldGroup,
      ...after.groups.filter((g) => g.id !== "style" && g.id !== "world")
    ];
    worldGroup.variants[0] = {
      id: "v-1",
      name: "铁血因果",
      content: "朝臣每一步皆有代价。"
    };
    styleGroup.variants.push({
      id: "variant-1",
      name: "奏疏体",
      content: "用词古雅。"
    });
    after.modes[0] = {
      ...after.modes[0]!,
      instruction: "交付一章，约 2000 字。",
      requiredInputs: ["rules", "characters"],
      selection: { style: "variant-1" }
    };
    after.samples[0] = {
      name: "金殿试运行",
      rules: "朝会制度与御史台",
      characters: "丞相",
      entries: "",
      state: "",
      previous: "",
      task: "写弹劾"
    };

    const review: DwPresetChangeReview = {
      scope: { bookId: "book_1", bookType: "short" },
      presetId: before.id,
      baseVersion: before.version,
      summary: "调整掌世者、部件与默认搭配",
      before,
      after
    };

    const html = await renderToString(
      createSSRApp(DwPresetChangeReviewComponent, {
        review,
        requestId: "req_1"
      })
    );

    for (const expected of [
      "古风权谋 · v1",
      "调整掌世者、部件与默认搭配",
      "朝堂权谋",
      "御史中丞",
      "严审朝堂各方动机与代价。",
      "谨遵台规。",
      "铁血因果",
      "朝臣每一步皆有代价。",
      "奏疏体",
      "用词古雅。",
      "交付一章，约 2000 字。",
      "金殿试运行",
      "朝会制度与御史台"
    ]) {
      expect(html).toContain(expected);
    }

    const request: AgentUserInputRequestedPayload = {
      sessionId: "session_1",
      runId: "run_1",
      requestId: "req_1",
      toolCallId: "tool_1",
      source: "dw_preset_change",
      presetReview: review,
      questions: [
        {
          id: "preset-change",
          question: "审阅预设「古风权谋」的局部修改",
          options: [
            { id: "accept", label: "接受并保存" },
            { id: "reject", label: "拒绝修改" }
          ]
        }
      ],
      runtime: { mode: "local-faux", provider: "example", model: "fixture" }
    };

    vi.stubGlobal("window", {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    });
    const cardHtml = await renderToString(
      createSSRApp(AgentUserInputCard, {
        request,
        submitting: false
      })
    );
    expect(cardHtml).toContain("is-prompt-review");
    expect(cardHtml).toContain("预设修改审阅");
    expect(cardHtml).toContain("古风权谋 · v1");
  });
});
