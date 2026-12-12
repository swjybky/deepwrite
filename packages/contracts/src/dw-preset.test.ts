import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  CommandEnvelopeSchema,
  createEnvelope,
  DW_PRESET_LIMITS,
  DwPresetSchema,
  createBlankDwPreset,
  type DwPresetWorldInput
} from "./index";

function validPreset(): z.input<typeof DwPresetSchema> {
  return {
    format: "deepwrite.dw-preset",
    schemaVersion: 1,
    id: "cold-world-keeper",
    name: "冷面掌世者",
    description: "世界规则优先",
    version: 3,
    persona: {
      name: "掌世者",
      prompt: "我是这个世界的运转者。",
      dialogue: [
        { speaker: "user", text: "说说你的准则。" },
        { speaker: "persona", text: "世界规则高于你的期待。" }
      ]
    },
    groups: [
      {
        id: "style",
        name: "文笔",
        variants: [
          { id: "plain", name: "冷白描", content: "短句。" },
          { id: "warm", name: "暖", content: "长句。" }
        ]
      },
      { id: "world", name: "世界运转法", variants: [] }
    ],
    modes: [
      {
        id: "plot",
        name: "推演剧情",
        instruction: "交付剧情方案。",
        requiredInputs: ["rules", "state"],
        selection: { style: "plain", world: null }
      }
    ],
    samples: [{ name: "样例", rules: "规则" }]
  };
}

function issues(value: unknown): string {
  const parsed = DwPresetSchema.safeParse(value);
  return parsed.success
    ? ""
    : parsed.error.issues.map((issue) => issue.message).join("|");
}

describe("DW preset file schema", () => {
  it("accepts a complete preset and fills sample defaults", () => {
    const parsed = DwPresetSchema.parse(validPreset());
    expect(parsed.samples[0]).toMatchObject({ name: "样例", state: "" });
  });

  it("accepts the blank preset with six empty groups and one mode", () => {
    const blank = createBlankDwPreset({ id: "blank-1", name: "空白" });
    expect(blank.groups.map(({ id }) => id)).toEqual([
      "world",
      "chapter",
      "style",
      "emotion",
      "tone",
      "pov"
    ]);
    expect(blank.groups.every(({ variants }) => variants.length === 0)).toBe(
      true
    );
    expect(blank.modes).toHaveLength(1);
    expect(blank.version).toBe(1);
    expect(DwPresetSchema.safeParse(blank).success).toBe(true);
  });

  it("rejects a wrong format, schema version or file-unsafe id", () => {
    expect(
      DwPresetSchema.safeParse({ ...validPreset(), format: "x" }).success
    ).toBe(false);
    expect(
      DwPresetSchema.safeParse({ ...validPreset(), schemaVersion: 2 }).success
    ).toBe(false);
    for (const id of ["../evil", "a/b", "", "a b", ".hidden"])
      expect(DwPresetSchema.safeParse({ ...validPreset(), id }).success).toBe(
        false
      );
  });

  it("enforces the text limits at the boundary", () => {
    const max = DW_PRESET_LIMITS.textCharacters;
    const at = validPreset();
    at.persona.prompt = "字".repeat(max);
    at.groups[0]!.variants[0]!.content = "字".repeat(max);
    // Two 20,000-character texts of 3-byte characters stay under 1 MB.
    expect(issues(at)).toBe("");

    const prompt = validPreset();
    prompt.persona.prompt = "字".repeat(max + 1);
    expect(issues(prompt)).toContain("掌世者提示词");
    const content = validPreset();
    content.groups[0]!.variants[0]!.content = "字".repeat(max + 1);
    expect(issues(content)).toContain("版本内容");
  });

  it("limits groups, variants, modes and dialogue", () => {
    const groups = validPreset();
    groups.groups = Array.from({ length: 13 }, (_, index) => ({
      id: `g${index}`,
      name: `组${index}`,
      variants: []
    }));
    groups.modes[0]!.selection = {};
    expect(issues(groups)).toContain("部件组最多 12 个");

    const variants = validPreset();
    variants.groups[0]!.variants = Array.from({ length: 13 }, (_, index) => ({
      id: `v${index}`,
      name: `版本${index}`,
      content: ""
    }));
    variants.modes[0]!.selection = {};
    expect(issues(variants)).toContain("最多 12 个版本");

    const noModes = { ...validPreset(), modes: [] };
    expect(issues(noModes)).toContain("至少需要一个搭配");
    const modes = validPreset();
    modes.modes = Array.from({ length: 65 }, (_, index) => ({
      id: `m${index}`,
      name: `搭配${index}`,
      instruction: "",
      requiredInputs: [],
      selection: {}
    })) as typeof modes.modes;
    expect(issues(modes)).toContain("搭配最多 64 个");

    const dialogue = validPreset();
    dialogue.persona.dialogue = Array.from({ length: 21 }, (_, index) => ({
      speaker: index % 2 === 0 ? "user" : "persona",
      text: "话"
    })) as typeof dialogue.persona.dialogue;
    expect(issues(dialogue)).toContain("最多 20 条");
  });

  it("requires a non-empty dialogue to end with the persona", () => {
    const preset = validPreset();
    preset.persona.dialogue = [
      { speaker: "persona", text: "我先说。" },
      { speaker: "user", text: "好。" }
    ];
    expect(issues(preset)).toContain("必须以掌世者的发言结尾");
    preset.persona.dialogue = [];
    expect(issues(preset)).toBe("");
  });

  it("rejects duplicate group, variant and mode ids", () => {
    const groups = validPreset();
    groups.groups[1]!.id = "style";
    expect(issues(groups)).toContain("部件组 id「style」重复");
    const variants = validPreset();
    variants.groups[0]!.variants[1]!.id = "plain";
    expect(issues(variants)).toContain("版本 id「plain」重复");
    const modes = validPreset();
    modes.modes.push({ ...modes.modes[0]! });
    expect(issues(modes)).toContain("搭配 id「plot」重复");
  });

  it("rejects selections that point at a missing group or variant", () => {
    const group = validPreset();
    group.modes[0]!.selection = { missing: null };
    expect(issues(group)).toContain("不存在的部件组「missing」");
    const variant = validPreset();
    variant.modes[0]!.selection = { style: "nope" };
    expect(issues(variant)).toContain("不存在的版本「nope」");
  });

  it("rejects unknown required inputs, duplicates and unknown keys", () => {
    const unknown = validPreset();
    unknown.modes[0]!.requiredInputs = [
      "rules",
      "plot"
    ] as unknown as DwPresetWorldInput[];
    expect(DwPresetSchema.safeParse(unknown).success).toBe(false);
    const duplicate = validPreset();
    duplicate.modes[0]!.requiredInputs = ["rules", "rules"];
    expect(issues(duplicate)).toContain("必填输入不能重复");
    expect(
      DwPresetSchema.safeParse({ ...validPreset(), extra: true }).success
    ).toBe(false);
  });

  it("rejects a preset whose serialized file exceeds 1 MB", () => {
    const preset = validPreset();
    preset.samples = Array.from({ length: 10 }, (_, index) => ({
      name: `样例${index}`,
      rules: "字".repeat(20_000),
      characters: "字".repeat(20_000),
      entries: "",
      state: "",
      previous: ""
    }));
    expect(issues(preset)).toContain("超过 1 MB");
  });
});

describe("DW preset commands", () => {
  it("accepts the public commands and the internal core command", () => {
    const options = { id: "cmd_1" };
    for (const [type, payload] of [
      ["dwPreset.list", {}],
      ["dwPreset.get", { id: "a" }],
      ["dwPreset.save", { preset: validPreset() }],
      ["dwPreset.create", { name: "新" }],
      ["dwPreset.duplicate", { id: "a" }],
      ["dwPreset.delete", { id: "a" }],
      ["dwPreset.import", {}],
      ["dwPreset.export", { id: "a" }],
      ["dwPreset.importPreset", { preset: validPreset() }],
      [
        "dwPreset.testRun",
        {
          requestId: "r1",
          preset: validPreset(),
          variants: {},
          world: { task: "写" },
          locale: "zh-CN"
        }
      ],
      ["dwPreset.cancelTestRun", { requestId: "r1" }],
      [
        "dwPreset.core",
        { directory: "/tmp/presets", operation: { type: "list" } }
      ]
    ] as const)
      expect(
        CommandEnvelopeSchema.safeParse(createEnvelope(type, payload, options))
          .success,
        type
      ).toBe(true);
  });

  it("rejects an unsafe id in a command payload", () => {
    expect(
      CommandEnvelopeSchema.safeParse(
        createEnvelope("dwPreset.get", { id: "../x" }, { id: "cmd_1" })
      ).success
    ).toBe(false);
  });
});
