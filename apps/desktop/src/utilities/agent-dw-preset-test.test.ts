import { describe, expect, it } from "vitest";
import {
  CommandEnvelopeSchema,
  createBlankDwPreset,
  createEnvelope
} from "@deepwrite/contracts";
import {
  cancelDwPresetTestCommand,
  runDwPresetTestCommand
} from "./agent-dw-preset-test";

function command(requestId: string) {
  const parsed = CommandEnvelopeSchema.parse(
    createEnvelope(
      "agent.dw_preset_test_run",
      {
        requestId,
        preset: createBlankDwPreset({ id: "cold", name: "冷面掌世者" }),
        variants: {},
        world: { task: "写一章" },
        locale: "zh-CN"
      },
      { id: `cmd_${requestId}` }
    )
  );
  if (parsed.type !== "agent.dw_preset_test_run") throw new Error("type");
  return parsed;
}

describe("Agent DW preset test run", () => {
  it("answers a Faux run with the deduction and the delivery", async () => {
    const result = await runDwPresetTestCommand(command("one"));
    expect(result).toMatchObject({
      status: "accepted",
      payload: { ok: true, modelLabel: "DeepWrite Faux" }
    });
    const payload = (
      result as { payload: { deduction: string; delivery: string } }
    ).payload;
    expect(payload.deduction).toContain("推演");
    expect(payload.delivery).toContain("写一章");
  });

  it("refuses a request id that is already running and reports nothing to cancel afterwards", async () => {
    const first = runDwPresetTestCommand(command("two"));
    await expect(runDwPresetTestCommand(command("two"))).resolves.toMatchObject(
      {
        status: "rejected",
        error: { code: "dwPreset.test_duplicate_request" }
      }
    );
    await first;
    const cancel = CommandEnvelopeSchema.parse(
      createEnvelope(
        "agent.dw_preset_test_cancel",
        { requestId: "two" },
        { id: "cmd_cancel" }
      )
    );
    if (cancel.type !== "agent.dw_preset_test_cancel") throw new Error("type");
    expect(cancelDwPresetTestCommand(cancel)).toMatchObject({
      status: "accepted",
      payload: { cancelled: false }
    });
  });
});
