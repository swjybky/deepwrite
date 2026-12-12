import { describe, expect, it } from "vitest";
import {
  DW_PRESET_FIXED_MAX_CHARACTERS,
  DW_PRESET_WORLD_PACK_MAX_CHARACTERS,
  compileDwPreset,
  compileDwPresetFixed,
  describeDwPresetForRoster,
  parseDwPresetOutput,
  resolveDwPresetSelection,
  type DwPresetSelectionResult
} from "./dw-preset-compile";
import { createBlankDwPreset, type DwPreset } from "./dw-preset";

function makePreset(): DwPreset {
  const preset = createBlankDwPreset({ id: "demo", name: "示例" });
  preset.persona.name = "掌世者甲";
  preset.persona.prompt = "你是掌世者甲。";
  preset.groups = [
    {
      id: "style",
      name: "文笔",
      variants: [
        { id: "plain", name: "冷白描", content: "冷白描内容" },
        { id: "soft", name: "半句情话", content: "半句情话内容" },
        { id: "blank", name: "空版本", content: "  " }
      ]
    },
    {
      id: "tone",
      name: "基调",
      variants: [{ id: "daily", name: "日常", content: "日常内容" }]
    }
  ];
  preset.modes = [
    {
      id: "plot",
      name: "推演剧情",
      instruction: "给出剧情方案。",
      requiredInputs: ["rules", "state"],
      selection: { style: "plain", tone: null }
    },
    {
      id: "prose",
      name: "写正文",
      instruction: "",
      requiredInputs: ["characters"],
      selection: { tone: "daily" }
    }
  ];
  return preset;
}

function select(
  preset: DwPreset,
  input?: Parameters<typeof resolveDwPresetSelection>[1]
): DwPresetSelectionResult {
  const result = resolveDwPresetSelection(preset, input);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

describe("resolveDwPresetSelection", () => {
  it("defaults to the first mode and its selection", () => {
    const result = select(makePreset());
    expect(result.modeId).toBe("plot");
    expect(result.groups).toEqual([
      expect.objectContaining({
        groupId: "style",
        variantId: "plain",
        source: "mode"
      }),
      expect.objectContaining({
        groupId: "tone",
        variantId: null,
        source: "none"
      })
    ]);
  });

  it("resolves the mode by call, member default, then first", () => {
    const preset = makePreset();
    expect(select(preset, { memberDefaultMode: "写正文" }).modeId).toBe(
      "prose"
    );
    expect(
      select(preset, { mode: "plot", memberDefaultMode: "prose" }).modeId
    ).toBe("plot");
  });

  it("layers call over member over mode, with null meaning none", () => {
    const preset = makePreset();
    const member = select(preset, { memberOverrides: { style: "soft" } });
    expect(member.groups[0]).toMatchObject({
      variantId: "soft",
      source: "member"
    });
    const call = select(preset, {
      memberOverrides: { style: "soft" },
      callVariants: { 文笔: "空版本" }
    });
    expect(call.groups[0]).toMatchObject({
      variantId: "blank",
      source: "call"
    });
    const cleared = select(preset, {
      memberOverrides: { style: "soft" },
      callVariants: { style: null }
    });
    expect(cleared.groups[0]).toMatchObject({
      variantId: null,
      source: "call"
    });
    const memberNull = select(preset, { memberOverrides: { style: null } });
    expect(memberNull.groups[0]).toMatchObject({
      variantId: null,
      source: "member"
    });
  });

  it("matches groups and variants by id or name", () => {
    const result = select(makePreset(), {
      mode: "写正文",
      callVariants: { 基调: "daily", style: "半句情话" }
    });
    expect(result.groups.map((group) => group.variantId)).toEqual([
      "soft",
      "daily"
    ]);
  });

  it("reports unknown references", () => {
    const preset = makePreset();
    const code = (input: Parameters<typeof resolveDwPresetSelection>[1]) => {
      const result = resolveDwPresetSelection(preset, input);
      return result.ok ? "ok" : result.error.code;
    };
    expect(code({ mode: "不存在" })).toBe("mode_not_found");
    expect(code({ memberDefaultMode: "nope" })).toBe("mode_not_found");
    expect(code({ callVariants: { nope: "plain" } })).toBe("group_not_found");
    expect(code({ memberOverrides: { nope: null } })).toBe("group_not_found");
    expect(code({ callVariants: { style: "nope" } })).toBe("variant_not_found");
  });

  it("only routes to the member's enabled modes", () => {
    const preset = makePreset();
    const enabled = {
      memberEnabledModes: ["prose"],
      memberDefaultMode: "prose"
    };
    expect(select(preset, { ...enabled, mode: "写正文" }).modeId).toBe("prose");
    expect(select(preset, enabled).modeId).toBe("prose");
    expect(select(preset, { memberEnabledModes: ["prose"] }).modeId).toBe(
      "prose"
    );
    const refused = resolveDwPresetSelection(preset, {
      ...enabled,
      mode: "推演剧情"
    });
    expect(refused.ok ? null : refused.error.code).toBe("mode_not_enabled");
    expect(refused.ok ? "" : refused.error.message).toContain("「写正文」");
  });
});

describe("compileDwPreset", () => {
  const world = {
    rules: "规则正文",
    state: "状态正文",
    characters: "人物正文",
    task: "写第一章"
  };

  it("orders system sections and appends the boundary", () => {
    const preset = makePreset();
    preset.modes[0]!.selection = { style: "plain", tone: "daily" };
    const result = compileDwPreset(preset, select(preset), world);
    if (!result.ok) throw new Error(result.error.message);
    const { system, segments } = result.value;
    const order = [
      "你是掌世者甲。",
      "## 文笔\n\n冷白描内容",
      "## 基调\n\n日常内容",
      "## 本次任务要求\n\n给出剧情方案。",
      "【DW 预设运行边界】"
    ].map((part) => system.indexOf(part));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(system).toContain("<推演>");
    expect(system).toContain("<交付>");
    expect(segments.map((segment) => segment.kind)).toEqual([
      "persona",
      "variant",
      "variant",
      "mode",
      "boundary",
      "world",
      "task"
    ]);
    expect(segments[1]).toMatchObject({ groupId: "style", variantId: "plain" });
  });

  it("skips empty variants with a note and an empty instruction", () => {
    const preset = makePreset();
    const selection = select(preset, {
      mode: "prose",
      callVariants: { style: "blank" }
    });
    const result = compileDwPreset(preset, selection, {
      characters: "人物",
      task: "t"
    });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.system).not.toContain("## 文笔");
    expect(result.value.system).not.toContain("## 本次任务要求");
    expect(result.value.notes).toHaveLength(1);
    expect(result.value.notes[0]).toContain("空版本");
  });

  it("builds the world message with only non-empty fields", () => {
    const preset = makePreset();
    const result = compileDwPreset(preset, select(preset), {
      ...world,
      entries: "  "
    });
    if (!result.ok) throw new Error(result.error.message);
    const last = result.value.messages.at(-1)!;
    expect(last.role).toBe("user");
    expect(last.content).toBe(
      "〈世界〉\n### 规则\n规则正文\n\n### 人物\n人物正文\n\n### 世界状态\n状态正文\n〈/世界〉\n\n〈需求〉写第一章〈/需求〉"
    );
    expect(last.content).not.toContain("条目");
  });

  it("uses English headings for en-US but keeps the Chinese tags", () => {
    const preset = makePreset();
    const result = compileDwPreset(preset, select(preset), world, {
      locale: "en-US"
    });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.messages.at(-1)!.content).toContain("### Rules");
    expect(result.value.system).toContain("<推演>");
    expect(result.value.system).toContain("Runtime Boundary");
  });

  it("merges dialogue turns and prepends a user message when it starts with the persona", () => {
    const preset = makePreset();
    preset.persona.dialogue = [
      { speaker: "persona", text: "先说一句。" },
      { speaker: "persona", text: "再说一句。" },
      { speaker: "user", text: "好。" },
      { speaker: "persona", text: "收到。" }
    ];
    const result = compileDwPreset(preset, select(preset), world);
    if (!result.ok) throw new Error(result.error.message);
    const { messages } = result.value;
    expect(messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
      "user"
    ]);
    expect(messages[0]!.content).toBe("请说说你的准则。");
    expect(messages[1]!.content).toBe("先说一句。\n\n再说一句。");
    expect(result.value.segments.some((s) => s.kind === "dialogue")).toBe(true);
  });

  it("degrades the dialogue into the system prompt", () => {
    const preset = makePreset();
    preset.persona.dialogue = [
      { speaker: "user", text: "你好" },
      { speaker: "persona", text: "你好呀" }
    ];
    const result = compileDwPreset(preset, select(preset), world, {
      dialogueMode: "system"
    });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.messages).toHaveLength(1);
    expect(result.value.system).toContain("## 示范对话");
    expect(result.value.system).toContain("掌世者甲：你好呀");
    expect(result.value.system.indexOf("示范对话")).toBeLessThan(
      result.value.system.indexOf("## 文笔")
    );
    expect(result.value.notes).toHaveLength(1);
  });

  it("rejects missing inputs and an empty task", () => {
    const preset = makePreset();
    const selection = select(preset);
    const missing = compileDwPreset(preset, selection, {
      rules: "r",
      task: "t"
    });
    expect(missing.ok ? null : missing.error.code).toBe("missing_input");
    expect(missing.ok ? "" : missing.error.message).toContain("state");
    const empty = compileDwPreset(preset, selection, { ...world, task: "  " });
    expect(empty.ok ? null : empty.error.code).toBe("empty_task");
  });

  it("rejects an oversize world pack and an oversize fixed part", () => {
    const preset = makePreset();
    const selection = select(preset);
    const long = compileDwPreset(preset, selection, {
      ...world,
      rules: "x".repeat(DW_PRESET_WORLD_PACK_MAX_CHARACTERS)
    });
    expect(long.ok ? null : long.error.code).toBe("world_too_long");

    preset.persona.prompt = "x".repeat(20_000);
    preset.groups[0]!.variants[0]!.content = "y".repeat(20_000);
    preset.modes[0]!.instruction = "z".repeat(20_000);
    const fixed = compileDwPresetFixed(preset, select(preset));
    expect(fixed.ok ? null : fixed.error.code).toBe("fixed_too_long");
    expect(DW_PRESET_FIXED_MAX_CHARACTERS).toBe(60_000);
  });

  it("reports fixed characters without a world pack", () => {
    const preset = makePreset();
    const fixed = compileDwPresetFixed(preset, select(preset));
    if (!fixed.ok) throw new Error(fixed.error.message);
    expect(fixed.value.fixedCharacters).toBe(fixed.value.system.length);
    expect(fixed.value.messages).toEqual([]);
  });
});

describe("parseDwPresetOutput", () => {
  it("reads both segments", () => {
    const result = parseDwPresetOutput("<推演>想法</推演>\n<交付>正文</交付>");
    expect(result).toEqual({
      ok: true,
      value: { deduction: "想法", delivery: "正文" },
      warnings: []
    });
  });

  it("tolerates whitespace, a code fence and missing closing tags", () => {
    const fenced = parseDwPresetOutput(
      "```\n  < 推演 > 想法 </ 推演 >\n\n<交付>\n正文\n```".replace(
        /\n```$/u,
        "\n</交付>\n```"
      )
    );
    expect(fenced).toMatchObject({
      ok: true,
      value: { deduction: "想法", delivery: "正文" }
    });
    const unclosed = parseDwPresetOutput("<推演>想法\n<交付>正文到结尾");
    expect(unclosed).toMatchObject({
      ok: true,
      value: { deduction: "想法", delivery: "正文到结尾" }
    });
  });

  it("takes the first section when a tag repeats", () => {
    const result = parseDwPresetOutput(
      "<推演>一</推演><交付>甲</交付><交付>乙</交付>"
    );
    expect(result).toMatchObject({ ok: true, value: { delivery: "甲" } });
  });

  it("warns on a missing deduction and fails on a missing delivery", () => {
    const warned = parseDwPresetOutput("<交付>正文</交付>");
    expect(warned).toMatchObject({ ok: true, value: { deduction: "" } });
    expect(warned.ok && warned.warnings).toHaveLength(1);
    const failed = parseDwPresetOutput("<推演>只有推演</推演>");
    expect(failed).toMatchObject({
      ok: false,
      error: { code: "missing_delivery" },
      raw: "<推演>只有推演</推演>"
    });
    expect(parseDwPresetOutput("<交付>  </交付>").ok).toBe(false);
  });
});

describe("describeDwPresetForRoster", () => {
  it("lists modes, defaults, required inputs and replaceable groups", () => {
    const text = describeDwPresetForRoster(makePreset(), {
      defaultMode: "写正文"
    });
    expect(text).toContain("［DW 预设·无工具");
    expect(text).toContain("推演剧情（必填 rules, state）");
    expect(text).toContain("写正文（默认；必填 characters）");
    expect(text).toContain("文笔＝冷白描 | 半句情话 | 空版本");
    expect(text).toContain("基调＝日常");
  });

  it("lists only the member's enabled modes", () => {
    const text = describeDwPresetForRoster(makePreset(), {
      defaultMode: "plot",
      enabledModes: ["prose"]
    });
    expect(text).toContain("写正文（默认；必填 characters）");
    expect(text).not.toContain("推演剧情");
  });

  it("defaults to the first mode and omits an empty replaceable line", () => {
    const preset = makePreset();
    preset.groups = [];
    preset.modes = [preset.modes[0]!];
    preset.modes[0]!.requiredInputs = [];
    preset.modes[0]!.selection = {};
    const text = describeDwPresetForRoster(preset);
    expect(text).toContain("推演剧情（默认；无必填）");
    expect(text).not.toContain("可替换");
  });
});
