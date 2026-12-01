import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { effectScope } from "vue";
import {
  createBlankDwPreset,
  type DwPresetTestRunInput,
  type DwPresetTestRunResult
} from "@deepwrite/contracts/renderer";
import { useDwPresetTest } from "./useDwPresetTest";

const preset = createBlankDwPreset({ id: "cold", name: "冷面掌世者" });
const RESULT: DwPresetTestRunResult = {
  ok: true,
  deduction: "推演",
  delivery: "交付",
  warnings: [],
  durationMs: 1200
};

function setup(
  testRun: Mock<(input: DwPresetTestRunInput) => Promise<DwPresetTestRunResult>>
) {
  const cancelTestRun = vi.fn(async () => ({ cancelled: true }));
  vi.stubGlobal("window", {
    deepwrite: { dwPreset: { testRun, cancelTestRun } }
  });
  const scope = effectScope();
  const test = scope.run(() => useDwPresetTest(() => preset))!;
  test.world.task = "写一章";
  return { test, cancelTestRun, scope };
}

afterEach(() => vi.unstubAllGlobals());

describe("DW preset test run state", () => {
  it("runs the draft with the chosen mode, temporary versions and the default model", async () => {
    const testRun = vi.fn(async (_input: DwPresetTestRunInput) => RESULT);
    const { test } = setup(testRun);
    test.setChoice("style", "warm");
    await test.run(0, []);
    expect(testRun).toHaveBeenCalledOnce();
    expect(testRun.mock.calls[0]![0]).toMatchObject({
      preset,
      mode: "default",
      variants: { style: "warm" },
      world: { task: "写一章" },
      locale: "zh-CN"
    });
    expect(testRun.mock.calls[0]![0]).not.toHaveProperty("modelId");
    expect(test.cards.value[0]).toMatchObject({
      status: "done",
      result: RESULT
    });
    expect(test.finished.value).toBe(true);
  });

  it("keeps the first result next to a comparison run and drops the comparison on a new first run", async () => {
    const testRun = vi.fn(async (_input: DwPresetTestRunInput) => RESULT);
    const { test } = setup(testRun);
    await test.run(1, []);
    expect(testRun).not.toHaveBeenCalled();
    await test.run(0, []);
    test.setChoice("style", "warm");
    await test.run(1, []);
    expect(test.cards.value.map((card) => card?.status)).toEqual([
      "done",
      "done"
    ]);
    expect(test.cards.value[0]!.summary.variants).toEqual([]);
    expect(test.cards.value[1]!.summary.variants).toEqual([
      { group: "文笔", variant: "warm" }
    ]);
    await test.run(0, []);
    expect(test.cards.value).toHaveLength(1);
  });

  it("stops a run in flight through the cancel command", async () => {
    let reject: (reason: unknown) => void = () => undefined;
    const testRun = vi.fn(
      (_input: DwPresetTestRunInput) =>
        new Promise<DwPresetTestRunResult>((_resolve, fail) => {
          reject = fail;
        })
    );
    const { test, cancelTestRun } = setup(testRun);
    const running = test.run(0, []);
    expect(test.running.value).toBe(true);
    test.stop();
    expect(cancelTestRun).toHaveBeenCalledWith({
      requestId: expect.stringMatching(/^dwtest_/)
    });
    reject({ code: "dwPreset.test_cancelled", message: "试运行已取消。" });
    await running;
    expect(test.cards.value[0]!.status).toBe("stopped");
    expect(test.running.value).toBe(false);
  });

  it("shows the message of a failed run", async () => {
    const { test } = setup(
      vi.fn(async () => {
        throw { code: "dwPreset.test_disabled", message: "请先启用。" };
      })
    );
    await test.run(0, []);
    expect(test.cards.value[0]).toMatchObject({
      status: "failed",
      message: "请先启用。"
    });
  });

  it("clears the world pack and results when the preset changes", async () => {
    const { test } = setup(vi.fn(async () => RESULT));
    await test.run(0, []);
    test.reset();
    expect(test.cards.value).toEqual([]);
    expect(test.world.task).toBe("");
  });
});
