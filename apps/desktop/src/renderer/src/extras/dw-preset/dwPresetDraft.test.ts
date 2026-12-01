import { describe, expect, it } from "vitest";
import {
  DwPresetSchema,
  createBlankDwPreset,
  type DwPreset
} from "@deepwrite/contracts/renderer";
import {
  addDialogueTurn,
  addGroup,
  addMode,
  addVariant,
  canAddGroup,
  canAddMode,
  canAddVariant,
  copyVariant,
  countLabel,
  dialogueEndsWithPersona,
  firstPresetIssue,
  guideKeyForGroup,
  isDwPresetDirty,
  moveGroup,
  removeGroup,
  removeVariant,
  setModeSelection,
  toggleRequiredInput,
  uniqueName,
  updateDialogue,
  updateVariant
} from "./dwPresetDraft";

const labels = {
  persona: "掌世者",
  parts: "部件",
  modes: "搭配",
  info: "基本信息"
};

function sequence() {
  let next = 0;
  return (prefix: string) => `${prefix}-${(next += 1)}`;
}

function sample(): DwPreset {
  const blank = createBlankDwPreset({ id: "demo", name: "示例" });
  const withStyle = addVariant(blank, "style", "冷白描", "短句。", sequence());
  const withWarm = addVariant(
    withStyle.preset,
    "style",
    "暖",
    "长句。",
    () => "warm"
  );
  const preset = setModeSelection(
    setModeSelection(withWarm.preset, "default", "style", withStyle.id),
    "default",
    "tone",
    null
  );
  return preset;
}

describe("part groups", () => {
  it("removes a group and every selection that points at it", () => {
    const preset = sample();
    expect(preset.modes[0]!.selection).toHaveProperty("style");
    const next = removeGroup(preset, "style");
    expect(next.groups.map(({ id }) => id)).not.toContain("style");
    expect(next.modes[0]!.selection).toEqual({});
    expect(DwPresetSchema.safeParse(next).success).toBe(true);
  });

  it("removes a variant and clears only the selections that used it", () => {
    const preset = sample();
    const [first, second] = preset.groups.find(
      ({ id }) => id === "style"
    )!.variants;
    const withSecond = addMode(preset, "另一套", sequence()).preset;
    const both = setModeSelection(
      withSecond,
      withSecond.modes[1]!.id,
      "style",
      second!.id
    );
    const next = removeVariant(both, "style", first!.id);
    expect(next.modes[0]!.selection).toEqual({});
    expect(next.modes[1]!.selection).toEqual({ style: second!.id });
    expect(DwPresetSchema.safeParse(next).success).toBe(true);
  });

  it("moves groups one step and stops at both ends", () => {
    const preset = createBlankDwPreset({ id: "demo", name: "示例" });
    const ids = (value: DwPreset) => value.groups.map(({ id }) => id);
    expect(ids(moveGroup(preset, "style", -1)).slice(0, 3)).toEqual([
      "world",
      "style",
      "chapter"
    ]);
    expect(ids(moveGroup(preset, "world", -1))).toEqual(ids(preset));
    expect(ids(moveGroup(preset, "pov", 1))).toEqual(ids(preset));
  });

  it("adds groups with ids the schema accepts and reports the limits", () => {
    let preset = createBlankDwPreset({ id: "demo", name: "示例" });
    expect(canAddGroup(preset)).toBe(true);
    for (let index = 0; index < 6; index += 1)
      preset = addGroup(preset, `组${index}`).preset;
    expect(preset.groups).toHaveLength(12);
    expect(canAddGroup(preset)).toBe(false);
    expect(DwPresetSchema.safeParse(preset).success).toBe(true);
  });

  it("limits variants per group", () => {
    let preset = createBlankDwPreset({ id: "demo", name: "示例" });
    for (let index = 0; index < 12; index += 1)
      preset = addVariant(preset, "world", `版本${index}`).preset;
    expect(canAddVariant(preset.groups[0]!)).toBe(false);
  });
});

describe("variants", () => {
  it("copies a variant under a new id and suffixes a taken name", () => {
    const preset = sample();
    const source = preset.groups.find(({ id }) => id === "style")!.variants[0]!;
    const copied = copyVariant(preset, "style", source, (name) => name);
    const variants = copied.preset.groups.find(
      ({ id }) => id === "style"
    )!.variants;
    expect(variants).toHaveLength(3);
    expect(variants[2]).toMatchObject({
      name: "冷白描（2）",
      content: "短句。"
    });
    expect(variants[2]!.id).not.toBe(source.id);
    expect(copied.id).toBe(variants[2]!.id);
  });

  it("copies into another preset without sharing state", () => {
    const source = sample().groups.find(({ id }) => id === "style")!
      .variants[0]!;
    const target = createBlankDwPreset({ id: "other", name: "另一个" });
    const copied = copyVariant(target, "style", source, (name) => name);
    expect(
      copied.preset.groups.find(({ id }) => id === "style")!.variants[0]
    ).toMatchObject({ name: "冷白描", content: "短句。" });
    const edited = updateVariant(copied.preset, "style", copied.id, {
      content: "改过"
    });
    expect(source.content).toBe("短句。");
    expect(
      edited.groups.find(({ id }) => id === "style")!.variants[0]!.content
    ).toBe("改过");
  });

  it("avoids an id already used in the group", () => {
    const preset = addVariant(
      createBlankDwPreset({ id: "demo", name: "示例" }),
      "world",
      "甲",
      "",
      () => "same"
    ).preset;
    const calls = ["same", "same", "fresh"];
    const next = addVariant(preset, "world", "乙", "", () => calls.shift()!);
    expect(next.id).toBe("fresh");
  });
});

describe("modes", () => {
  it("toggles required inputs and selections", () => {
    let preset = createBlankDwPreset({ id: "demo", name: "示例" });
    preset = toggleRequiredInput(preset, "default", "rules");
    preset = toggleRequiredInput(preset, "default", "state");
    preset = toggleRequiredInput(preset, "default", "rules");
    expect(preset.modes[0]!.requiredInputs).toEqual(["state"]);
    expect(canAddMode(preset)).toBe(true);
  });

  it("names added modes uniquely", () => {
    const preset = addMode(
      createBlankDwPreset({ id: "demo", name: "示例" }),
      "默认搭配"
    ).preset;
    expect(preset.modes.map(({ name }) => name)).toEqual([
      "默认搭配",
      "默认搭配（2）"
    ]);
  });
});

describe("dialogue", () => {
  it("alternates the speaker of new turns, starting with the user", () => {
    let preset = createBlankDwPreset({ id: "demo", name: "示例" });
    preset = addDialogueTurn(preset);
    preset = addDialogueTurn(preset);
    expect(preset.persona.dialogue.map(({ speaker }) => speaker)).toEqual([
      "user",
      "persona"
    ]);
  });

  it("reports whether the dialogue ends with the persona", () => {
    expect(dialogueEndsWithPersona([])).toBe(true);
    expect(dialogueEndsWithPersona([{ speaker: "user", text: "你好" }])).toBe(
      false
    );
    expect(
      dialogueEndsWithPersona([
        { speaker: "user", text: "你好" },
        { speaker: "persona", text: "我在。" }
      ])
    ).toBe(true);
  });
});

describe("validation and dirtiness", () => {
  it("locates the first schema issue by tab and visible names", () => {
    const preset = sample();
    const style = preset.groups.find(({ id }) => id === "style")!;
    const broken = updateVariant(preset, "style", style.variants[0]!.id, {
      name: ""
    });
    expect(firstPresetIssue(broken, labels)).toMatchObject({
      tab: "parts",
      location: "部件 › 文笔"
    });
    expect(firstPresetIssue(preset, labels)).toBeNull();
    expect(
      firstPresetIssue(
        updateDialogue(preset, [{ speaker: "user", text: "你好" }]),
        labels
      )
    ).toEqual({
      tab: "persona",
      location: "掌世者",
      message: "对话体宣言必须以掌世者的发言结尾。"
    });
    expect(firstPresetIssue({ ...preset, name: " " }, labels)?.tab).toBe(
      "info"
    );
  });

  it("detects unsaved changes by content", () => {
    const preset = sample();
    expect(isDwPresetDirty(preset, structuredClone(preset))).toBe(false);
    expect(isDwPresetDirty(preset, { ...preset, description: "改" })).toBe(
      true
    );
    expect(isDwPresetDirty(null, null)).toBe(false);
  });
});

describe("helpers", () => {
  it("matches guides only for the six preset groups", () => {
    expect(guideKeyForGroup("style")).toBe("style");
    expect(guideKeyForGroup("pov")).toBe("pov");
    expect(guideKeyForGroup("group-1a2b")).toBeNull();
  });

  it("formats counts against the 20,000 limit", () => {
    expect(countLabel("一二三")).toBe("3 / 20,000");
    expect(uniqueName("甲", ["甲", "甲（2）"])).toBe("甲（3）");
  });
});
