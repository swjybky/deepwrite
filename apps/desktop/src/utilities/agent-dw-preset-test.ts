import {
  DW_PRESET_TEST_ERROR_CODES,
  DwPresetTestRunCancelResultSchema,
  DwPresetTestRunResultSchema,
  type CommandEnvelope,
  type CommandResult
} from "@deepwrite/contracts";
import { runDwPresetTest } from "@deepwrite/pi-runtime-adapter";
import { AgentModelTestRegistry } from "./agent-model-test-registry";

const tests = new AgentModelTestRegistry();

export async function runDwPresetTestCommand(
  command: Extract<CommandEnvelope, { type: "agent.dw_preset_test_run" }>
): Promise<CommandResult> {
  const { requestId } = command.payload;
  const run = tests.begin(requestId);
  if (!run)
    return {
      status: "rejected",
      requestId: command.id,
      error: {
        code: DW_PRESET_TEST_ERROR_CODES.duplicate,
        message: "该试运行请求已在进行中。"
      }
    };
  try {
    const result = await runDwPresetTest(command.payload, run.signal);
    if (tests.wasCancelled(requestId))
      return {
        status: "rejected",
        requestId: command.id,
        error: {
          code: DW_PRESET_TEST_ERROR_CODES.cancelled,
          message: "试运行已取消。"
        }
      };
    return {
      status: "accepted",
      requestId: command.id,
      payload: DwPresetTestRunResultSchema.parse(result)
    };
  } finally {
    tests.finish(requestId);
  }
}

export function cancelDwPresetTestCommand(
  command: Extract<CommandEnvelope, { type: "agent.dw_preset_test_cancel" }>
): CommandResult {
  return {
    status: "accepted",
    requestId: command.id,
    payload: DwPresetTestRunCancelResultSchema.parse({
      cancelled: tests.cancel(command.payload.requestId)
    })
  };
}

export function abortDwPresetTests(): void {
  tests.abortAll();
}
