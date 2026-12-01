import type { StreamFn } from "@earendil-works/pi-agent-core";
import { createModels, fauxProvider } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import {
  compileDwPreset,
  createBlankDwPreset,
  resolveDwPresetSelection,
  type AgentDwPresetTestRunPayload,
  type DwPreset
} from "@deepwrite/contracts";
import { runDwPresetOnce, runDwPresetTest } from "./subagent-dw-preset";

function makePreset(): DwPreset {
  const preset = createBlankDwPreset({ id: "keeper", name: "冷面掌世者" });
  preset.persona.prompt = "我运转这个世界。";
  preset.groups = [
    {
      id: "style",
      name: "文笔",
      variants: [{ id: "plain", name: "冷白描", content: "短句。" }]
    }
  ];
  preset.modes = [
    {
      id: "chapter",
      name: "写一章",
      instruction: "交付一章。",
      requiredInputs: ["rules"],
      selection: { style: "plain" }
    }
  ];
  return preset;
}

function request(
  patch: Partial<AgentDwPresetTestRunPayload> = {}
): AgentDwPresetTestRunPayload {
  return {
    requestId: "dwtest_1",
    preset: makePreset(),
    mode: "chapter",
    variants: {},
    world: { rules: "禁止飞行。", task: "写第一章" },
    locale: "zh-CN",
    ...patch
  };
}

describe("DW preset test run", () => {
  it("answers with the local Faux reply in two segments when no model is given", async () => {
    const result = await runDwPresetTest(request());
    expect(result).toMatchObject({
      ok: true,
      modelLabel: "DeepWrite Faux",
      warnings: []
    });
    expect(result.deduction).toContain("本地 Faux 推演（搭配「写一章」）");
    expect(result.delivery).toContain("写第一章");
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("uses the English Faux reply for the English locale", async () => {
    const result = await runDwPresetTest(request({ locale: "en-US" }));
    expect(result.ok).toBe(true);
    expect(result.delivery).toContain("Local Faux delivery");
  });

  it("reports selection and world pack problems without calling a model", async () => {
    await expect(
      runDwPresetTest(request({ mode: "missing" }))
    ).resolves.toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("不存在") }
    });
    await expect(
      runDwPresetTest(request({ world: { task: "写" } }))
    ).resolves.toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("rules") }
    });
    await expect(
      runDwPresetTest(request({ variants: { style: "nope" } }))
    ).resolves.toMatchObject({ ok: false });
  });

  it("returns the whole reply when it has no delivery", async () => {
    const preset = makePreset();
    const selection = resolveDwPresetSelection(preset, { mode: "chapter" });
    if (!selection.ok) throw new Error("selection");
    const compiled = compileDwPreset(preset, selection.value, {
      rules: "a",
      task: "b"
    });
    if (!compiled.ok) throw new Error("compile");
    const models = createModels();
    const faux = fauxProvider({
      api: "deepwrite-faux",
      provider: "deepwrite",
      models: [{ id: "m", reasoning: true }]
    });
    models.setProvider(faux.provider);
    const run = await runDwPresetOnce({
      input: { promptLocale: "zh-CN", parentSessionId: "s" },
      compiled: compiled.value,
      resolved: {
        model: faux.getModel("m")!,
        streamFn: models.streamSimple.bind(models) as StreamFn,
        thinkingLevel: "medium"
      },
      base: {
        parentToolCallId: "t",
        subagentRunId: "r",
        subagentId: "x",
        name: "n",
        runtime: { provider: "deepwrite", model: "m", mode: "local-faux" }
      },
      emitProgress: () => {},
      identity: {
        presetName: preset.name,
        personaName: preset.persona.name,
        modeName: "写一章",
        variants: []
      },
      fauxReply: "只有推演，没有标签。"
    });
    expect(run.status).toBe("error");
    expect(run.parsed).toBeUndefined();
    expect(run.raw).toBe("只有推演，没有标签。");
  });
});
