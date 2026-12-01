import { describe, expect, it } from "vitest";
import {
  DW_PRESET_FIXED_MAX_CHARACTERS,
  DwPresetSchema,
  createBlankDwPreset,
  type DwPreset
} from "@deepwrite/contracts/renderer";
import {
  FOLLOW_MODE,
  NO_VARIANT,
  callVariants,
  canSaveSample,
  describeRunConfig,
  emptyWorldForm,
  modeFixedCount,
  previewRequest,
  saveSample,
  segmentVariantLabel,
  worldFromSample
} from "./dwPresetTestRun";

function makePreset(): DwPreset {
  const preset = createBlankDwPreset({ id: "keeper", name: "冷面掌世者" });
  preset.persona.prompt = "我运转这个世界。";
  preset.persona.dialogue = [
    { speaker: "user", text: "你怎么写？" },
    { speaker: "persona", text: "我只写后果。" }
  ];
  preset.groups = [
    {
      id: "style",
      name: "文笔",
      variants: [
        { id: "plain", name: "冷白描", content: "短句。" },
        { id: "warm", name: "半句情话", content: "留半句。" },
        { id: "empty", name: "空版本", content: "  " }
      ]
    }
  ];
  preset.modes = [
    {
      id: "chapter",
      name: "写一章",
      instruction: "交付一章。",
      requiredInputs: ["rules"],
      selection: { style: "plain" }
    },
    {
      id: "plain-mode",
      name: "不选文笔",
      instruction: "",
      requiredInputs: [],
      selection: {}
    }
  ];
  return DwPresetSchema.parse(preset);
}

describe("fixed character count per mode", () => {
  it("counts the compiled fixed part of each mode", () => {
    const preset = makePreset();
    const withStyle = modeFixedCount(preset, "chapter", "zh-CN");
    const without = modeFixedCount(preset, "plain-mode", "zh-CN");
    expect(withStyle).toMatchObject({ ok: true });
    expect(without).toMatchObject({ ok: true });
    if (withStyle.ok && without.ok) {
      expect(withStyle.characters).toBeGreaterThan(without.characters);
      expect(withStyle.characters).toBeLessThan(DW_PRESET_FIXED_MAX_CHARACTERS);
    }
  });

  it("returns the compile error when the fixed part is too long", () => {
    const preset = makePreset();
    preset.groups[0]!.variants[0]!.content = "字".repeat(20_000);
    preset.groups[0]!.variants[1]!.content = "字".repeat(20_000);
    preset.persona.prompt = "字".repeat(20_000);
    preset.modes[1]!.selection = { style: "warm" };
    preset.modes[1]!.instruction = "字".repeat(20_000);
    const result = modeFixedCount(preset, "plain-mode", "zh-CN");
    expect(result).toMatchObject({
      ok: false,
      message: expect.stringContaining("60,000")
    });
  });

  it("reports an unknown mode", () => {
    expect(modeFixedCount(makePreset(), "gone", "zh-CN")).toMatchObject({
      ok: false
    });
  });
});

describe("request preview", () => {
  const world = { ...emptyWorldForm(), rules: "禁止飞行。", task: "写第一章" };

  it("shows the whole request with the segment sources", () => {
    const preview = previewRequest(
      makePreset(),
      { modeId: "chapter", choices: {}, world },
      "zh-CN"
    );
    if (!preview.ok) throw new Error(preview.message);
    expect(preview.worldProblem).toBeNull();
    expect(preview.compiled.system).toContain("我运转这个世界。");
    expect(preview.compiled.system).toContain("短句。");
    expect(preview.compiled.messages.map(({ role }) => role)).toEqual([
      "user",
      "assistant",
      "user"
    ]);
    expect(preview.worldCharacters).toBe("禁止飞行。写第一章".length);
    expect(preview.compiled.segments.map(({ kind }) => kind)).toEqual([
      "persona",
      "dialogue",
      "variant",
      "mode",
      "boundary",
      "world",
      "task"
    ]);
  });

  it("applies a temporary version and leaves a group out", () => {
    const preset = makePreset();
    const warm = previewRequest(
      preset,
      { modeId: "chapter", choices: { style: "warm" }, world },
      "zh-CN"
    );
    const off = previewRequest(
      preset,
      { modeId: "chapter", choices: { style: NO_VARIANT }, world },
      "zh-CN"
    );
    if (!warm.ok || !off.ok) throw new Error("preview");
    expect(warm.compiled.system).toContain("留半句。");
    expect(warm.compiled.system).not.toContain("短句。");
    expect(off.compiled.segments.some(({ kind }) => kind === "variant")).toBe(
      false
    );
  });

  it("notes an empty version and falls back to the fixed part for an incomplete world pack", () => {
    const preview = previewRequest(
      makePreset(),
      {
        modeId: "chapter",
        choices: { style: "empty" },
        world: emptyWorldForm()
      },
      "zh-CN"
    );
    if (!preview.ok) throw new Error(preview.message);
    expect(preview.worldCharacters).toBeNull();
    expect(preview.worldProblem).toContain("需求");
    expect(preview.compiled.notes).toEqual([expect.stringContaining("空版本")]);
  });

  it("fails for an unknown mode and labels variant segments", () => {
    const preset = makePreset();
    expect(
      previewRequest(
        preset,
        { modeId: "gone", choices: {}, world: emptyWorldForm() },
        "zh-CN"
      )
    ).toMatchObject({ ok: false });
    const preview = previewRequest(
      preset,
      { modeId: "chapter", choices: {}, world },
      "zh-CN"
    );
    if (!preview.ok) throw new Error(preview.message);
    const variant = preview.compiled.segments.find(
      ({ kind }) => kind === "variant"
    )!;
    expect(segmentVariantLabel(preset, variant)).toBe("文笔 · 冷白描");
    expect(
      segmentVariantLabel(preset, preview.compiled.segments[0]!)
    ).toBeNull();
  });
});

describe("call variants and run descriptions", () => {
  it("sends only the groups that left the mode's choice", () => {
    expect(callVariants({ a: FOLLOW_MODE, b: NO_VARIANT, c: "warm" })).toEqual({
      b: null,
      c: "warm"
    });
  });

  it("describes the mode, the temporary versions and the model", () => {
    expect(
      describeRunConfig(makePreset(), "chapter", { style: "warm" }, "模型甲")
    ).toEqual({
      modeName: "写一章",
      variants: [{ group: "文笔", variant: "半句情话" }],
      model: "模型甲"
    });
  });
});

describe("samples", () => {
  const world = { ...emptyWorldForm(), rules: "规则", task: "任务" };

  it("adds a sample and replaces one of the same name", () => {
    const preset = makePreset();
    const added = saveSample(preset, " 开场 ", world);
    expect(added.samples).toEqual([
      expect.objectContaining({ name: "开场", rules: "规则", task: "任务" })
    ]);
    expect(DwPresetSchema.safeParse(added).success).toBe(true);
    const replaced = saveSample(added, "开场", { ...world, task: "新任务" });
    expect(replaced.samples).toHaveLength(1);
    expect(replaced.samples[0]!.task).toBe("新任务");
    expect(preset.samples).toEqual([]);
  });

  it("loads a sample into the world form", () => {
    const saved = saveSample(makePreset(), "开场", world);
    expect(worldFromSample(saved.samples[0]!)).toEqual(world);
  });

  it("refuses an empty name and a new name beyond the limit", () => {
    let preset = makePreset();
    expect(canSaveSample(preset, "  ")).toBe(false);
    for (let index = 0; index < 10; index += 1)
      preset = saveSample(preset, `样例${index}`, world);
    expect(canSaveSample(preset, "新样例")).toBe(false);
    expect(canSaveSample(preset, "样例3")).toBe(true);
  });
});
