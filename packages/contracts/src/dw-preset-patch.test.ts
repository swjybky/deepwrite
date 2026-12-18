import { describe, expect, it } from "vitest";
import {
  DW_PRESET_LIMITS,
  createBlankDwPreset,
  type DwPreset
} from "./dw-preset";
import { dwPresetPatchOperationJsonSchema } from "./dw-preset-management";
import { applyDwPresetPatchOperations } from "./dw-preset-patch";

function fixturePreset(): DwPreset {
  const base = createBlankDwPreset({
    id: "preset_demo",
    name: "测试预设",
    description: "原有说明",
    personaName: "顾掌世"
  });
  return {
    ...base,
    persona: {
      name: "顾掌世",
      prompt: "第一条规则。\n第二条规则。\n保持冷峻。",
      dialogue: [
        { speaker: "user", text: "准备好了吗？" },
        { speaker: "persona", text: "开始推演。" }
      ]
    },
    groups: [
      {
        id: "world",
        name: "世界运转法",
        variants: [
          {
            id: "v-strict",
            name: "严苛法则",
            content: "代价必须兑现。\n不可降智。"
          },
          {
            id: "v-loose",
            name: "宽松法则",
            content: "节奏轻快。"
          }
        ]
      },
      {
        id: "style",
        name: "文笔",
        variants: [{ id: "v-plain", name: "白描", content: "短句为主。" }]
      }
    ],
    modes: [
      {
        id: "default",
        name: "默认搭配",
        instruction: "交付一幕正文，约 1200 字。",
        requiredInputs: ["rules", "characters"],
        selection: { world: "v-strict", style: "v-plain" }
      },
      {
        id: "outline",
        name: "纲要搭配",
        instruction: "只写行动纲要。",
        requiredInputs: ["rules"],
        selection: { world: "v-loose" }
      }
    ],
    samples: [
      {
        name: "样例一",
        rules: "灵气枯竭",
        characters: "韩立",
        entries: "",
        state: "",
        previous: "",
        task: "写开场"
      }
    ]
  };
}

describe("dwPresetPatchOperationJsonSchema", () => {
  it("exports a clean draft-7 JSON schema without unsupported refine errors", () => {
    const schema = dwPresetPatchOperationJsonSchema() as {
      oneOf?: Array<{ properties?: Record<string, unknown> }>;
    };
    expect(Array.isArray(schema.oneOf)).toBe(true);
    expect(schema.oneOf).toHaveLength(13);
  });
});

describe("applyDwPresetPatchOperations", () => {
  it("updates preset info and preserves immutable metadata", () => {
    const current = fixturePreset();
    const next = applyDwPresetPatchOperations(current, [
      { action: "update-info", name: "新预设名称", description: "更新后的说明" }
    ]);
    expect(next.name).toBe("新预设名称");
    expect(next.description).toBe("更新后的说明");
    expect(next.id).toBe(current.id);
    expect(next.version).toBe(current.version);
    expect(next.format).toBe(current.format);
    expect(next.schemaVersion).toBe(current.schemaVersion);
  });

  it("updates persona name, prompt replacements, full prompt, and dialogue", () => {
    const current = fixturePreset();
    const patched = applyDwPresetPatchOperations(current, [
      {
        action: "update-persona",
        name: "沈掌世",
        promptReplacements: [
          { originalText: "第二条规则。", newText: "第二条规则：因果必报。" }
        ],
        dialogue: [
          { speaker: "user", text: "请按准则执行" },
          { speaker: "persona", text: "谨遵准则。" }
        ]
      }
    ]);
    expect(patched.persona).toEqual({
      name: "沈掌世",
      prompt: "第一条规则。\n第二条规则：因果必报。\n保持冷峻。",
      dialogue: [
        { speaker: "user", text: "请按准则执行" },
        { speaker: "persona", text: "谨遵准则。" }
      ]
    });

    const rewritten = applyDwPresetPatchOperations(current, [
      { action: "update-persona", prompt: "全新提示词", dialogue: [] }
    ]);
    expect(rewritten.persona.prompt).toBe("全新提示词");
    expect(rewritten.persona.dialogue).toEqual([]);
  });

  it("manages groups (add auto-id, rename, move up/down, remove with cascade)", () => {
    const current = fixturePreset();
    const added = applyDwPresetPatchOperations(current, [
      { action: "add-group", name: "叙事节奏" },
      { action: "update-group", groupId: "style", name: "文风", move: "up" }
    ]);
    expect(added.groups.map((g) => g.id)).toEqual([
      "style",
      "world",
      "group-1"
    ]);
    expect(added.groups[0]!.name).toBe("文风");

    const removed = applyDwPresetPatchOperations(current, [
      { action: "remove-group", groupId: "world" }
    ]);
    expect(removed.groups.map((g) => g.id)).toEqual(["style"]);
    expect(removed.modes[0]!.selection).toEqual({ style: "v-plain" });
    expect(removed.modes[1]!.selection).toEqual({});
  });

  it("rejects out-of-bounds group moves and duplicate group ids", () => {
    const current = fixturePreset();
    expect(() =>
      applyDwPresetPatchOperations(current, [
        { action: "update-group", groupId: "world", move: "up" }
      ])
    ).toThrow("首位");
    expect(() =>
      applyDwPresetPatchOperations(current, [
        { action: "update-group", groupId: "style", move: "down" }
      ])
    ).toThrow("末位");
    expect(() =>
      applyDwPresetPatchOperations(current, [
        { action: "add-group", id: "world", name: "冲突组" }
      ])
    ).toThrow("已存在");
  });

  it("manages variants (add, update full/replacement, remove with cascade)", () => {
    const current = fixturePreset();
    const updated = applyDwPresetPatchOperations(current, [
      {
        action: "add-variant",
        groupId: "style",
        name: "浓墨重彩",
        content: "善用比喻。"
      },
      {
        action: "update-variant",
        groupId: "world",
        variantId: "v-strict",
        name: "极严苛法则",
        contentReplacements: [
          { originalText: "不可降智。", newText: "配角同样有完整动机。" }
        ]
      }
    ]);
    expect(updated.groups[1]!.variants[1]).toEqual({
      id: "variant-1",
      name: "浓墨重彩",
      content: "善用比喻。"
    });
    expect(updated.groups[0]!.variants[0]).toEqual({
      id: "v-strict",
      name: "极严苛法则",
      content: "代价必须兑现。\n配角同样有完整动机。"
    });

    const removed = applyDwPresetPatchOperations(current, [
      { action: "remove-variant", groupId: "world", variantId: "v-strict" }
    ]);
    expect(removed.modes[0]!.selection).toEqual({ style: "v-plain" });
    expect(removed.modes[1]!.selection).toEqual({ world: "v-loose" });
  });

  it("manages modes including selectionPatch incremental merge and null clearing", () => {
    const current = fixturePreset();
    const next = applyDwPresetPatchOperations(current, [
      {
        action: "add-mode",
        name: "细腻模式",
        instruction: "放慢节奏",
        requiredInputs: ["rules", "state"],
        selection: { world: "v-strict", style: null }
      },
      {
        action: "update-mode",
        modeId: "default",
        instructionReplacements: [
          { originalText: "约 1200 字。", newText: "约 1800 字。" }
        ],
        requiredInputs: ["rules", "previous"],
        selectionPatch: { world: "v-loose", style: null }
      }
    ]);
    expect(next.modes[2]).toEqual({
      id: "mode-1",
      name: "细腻模式",
      instruction: "放慢节奏",
      requiredInputs: ["rules", "state"],
      selection: { world: "v-strict" }
    });
    expect(next.modes[0]).toEqual({
      id: "default",
      name: "默认搭配",
      instruction: "交付一幕正文，约 1800 字。",
      requiredInputs: ["rules", "previous"],
      selection: { world: "v-loose" }
    });

    const removedMode = applyDwPresetPatchOperations(current, [
      { action: "remove-mode", modeId: "outline" }
    ]);
    expect(removedMode.modes.map((m) => m.id)).toEqual(["default"]);

    expect(() =>
      applyDwPresetPatchOperations(removedMode, [
        { action: "remove-mode", modeId: "default" }
      ])
    ).toThrow("最后一个搭配");
  });

  it("manages samples (upsert by name, append new, remove, enforce limit)", () => {
    const current = fixturePreset();
    const next = applyDwPresetPatchOperations(current, [
      {
        action: "upsert-sample",
        sample: {
          name: "样例一",
          rules: "新规则",
          characters: "韩立",
          entries: "",
          state: "",
          previous: "",
          task: "改写开场"
        }
      },
      {
        action: "upsert-sample",
        sample: {
          name: "样例二",
          rules: "",
          characters: "",
          entries: "",
          state: "",
          previous: "",
          task: "新测试"
        }
      }
    ]);
    expect(next.samples).toHaveLength(2);
    expect(next.samples[0]!.rules).toBe("新规则");
    expect(next.samples[1]!.name).toBe("样例二");

    const afterRemove = applyDwPresetPatchOperations(next, [
      { action: "remove-sample", name: "样例一" }
    ]);
    expect(afterRemove.samples.map((s) => s.name)).toEqual(["样例二"]);
  });

  it("rejects missing, ambiguous, mutually exclusive, empty, or no-op changes", () => {
    const current = fixturePreset();
    current.persona.prompt = "重复片段\n重复片段";

    expect(() =>
      applyDwPresetPatchOperations(current, [
        {
          action: "update-persona",
          promptReplacements: [{ originalText: "不存在", newText: "新" }]
        }
      ])
    ).toThrow("没有找到");

    expect(() =>
      applyDwPresetPatchOperations(current, [
        {
          action: "update-persona",
          promptReplacements: [{ originalText: "重复片段", newText: "新" }]
        }
      ])
    ).toThrow("出现多次");

    expect(() =>
      applyDwPresetPatchOperations(current, [
        {
          action: "update-persona",
          prompt: "整篇",
          promptReplacements: [{ originalText: "重复片段", newText: "新" }]
        }
      ])
    ).toThrow("二选一");

    expect(() =>
      applyDwPresetPatchOperations(current, [{ action: "update-info" }])
    ).toThrow("至少需要");

    expect(() =>
      applyDwPresetPatchOperations(current, [
        { action: "update-info", name: current.name }
      ])
    ).toThrow("没有变化");
  });

  it("enforces dialogue ending with persona, mode selection refs, sample cap, and 1MB limit", () => {
    const current = fixturePreset();
    expect(() =>
      applyDwPresetPatchOperations(current, [
        {
          action: "update-persona",
          dialogue: [{ speaker: "user", text: "只有用户发言" }]
        }
      ])
    ).toThrow("掌世者的发言结尾");

    expect(() =>
      applyDwPresetPatchOperations(current, [
        {
          action: "update-mode",
          modeId: "default",
          selectionPatch: { world: "missing-variant" }
        }
      ])
    ).toThrow("不存在版本");

    const nineMore = Array.from({ length: 10 }, (_, idx) => ({
      action: "upsert-sample" as const,
      sample: {
        name: `新样例${idx}`,
        rules: "",
        characters: "",
        entries: "",
        state: "",
        previous: "",
        task: "t"
      }
    }));
    expect(() => applyDwPresetPatchOperations(current, nineMore)).toThrow(
      "最多 10 个"
    );

    const huge = "字".repeat(DW_PRESET_LIMITS.textCharacters);
    const bigOps = Array.from({ length: 10 }, (_, idx) => ({
      action: "add-group" as const,
      id: `big-${idx}`,
      name: `大组${idx}`
    }));
    const withBigGroups = applyDwPresetPatchOperations(current, bigOps);
    expect(() =>
      applyDwPresetPatchOperations(withBigGroups, [
        ...Array.from({ length: 12 }, (_, idx) => ({
          action: "add-variant" as const,
          groupId: "big-0",
          name: `v${idx}`,
          content: huge
        })),
        ...Array.from({ length: 8 }, (_, idx) => ({
          action: "add-variant" as const,
          groupId: "big-1",
          name: `w${idx}`,
          content: huge
        }))
      ])
    ).toThrow("1 MB");
  });
});
