import type { ExternalControlErrorCode } from "@deepwrite/contracts/external-control";
import type { z } from "zod";
import { basename } from "node:path";
import {
  type ExternalListPresetsResultSchema,
  type ExternalAgentRun,
  type ExternalPresetTestResultSchema
} from "@deepwrite/contracts/external-control";

// Native/provider diagnostics can include paths, request headers or excerpts.
// Return a stable explanation for each code without reprinting that diagnostic.
export const remoteErrorMessages: Record<ExternalControlErrorCode, string> = {
  "external.disabled": "External access is disabled.",
  "external.unauthorized": "The owner has not authorized this operation.",
  "external.approval_pending": "Owner approval is pending.",
  "external.incompatible": "The desktop version is incompatible.",
  "external.app_unavailable": "The desktop is unavailable.",
  "external.not_ready": "The desktop could not finish this request.",
  "external.not_found": "The requested item was not found.",
  "external.invalid_input":
    "DeepWrite refused the operation. Check its parameters and required confirmations.",
  "external.busy":
    "The resource is busy. Try again when the current operation ends.",
  "external.stale_revision":
    "The resource changed. Read its current revision before writing."
};

export function remoteToolResult(tool: string, result: unknown): unknown {
  if (tool === "list_presets") {
    const value = result as z.infer<typeof ExternalListPresetsResultSchema>;
    return {
      ...value,
      invalid: value.invalid.map((entry) => ({
        fileName: basename(entry.fileName.replaceAll("\\", "/")),
        reason: "Invalid preset file."
      }))
    };
  }
  if (tool === "preset_test") {
    const value = result as z.infer<typeof ExternalPresetTestResultSchema>;
    return {
      ...value,
      ...(value.error && { error: "Preset test failed." }),
      ...(value.result && {
        result: {
          ...value.result,
          warnings: value.result.warnings.map(
            () => "Preset test reported a warning."
          ),
          ...(value.result.error && {
            error: { message: "Preset test failed." }
          })
        }
      })
    };
  }
  if (
    [
      "run_agent",
      "get_agent_run",
      "stop_agent_run",
      "answer_agent_question"
    ].includes(tool)
  ) {
    const value = result as ExternalAgentRun;
    return { ...value, ...(value.error && { error: "Agent run failed." }) };
  }
  return result;
}
