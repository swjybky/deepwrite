import {
  ManualRevisionResults,
  type CommandEnvelope,
  type CommandResult
} from "@deepwrite/contracts";
import {
  catalogCommandTimeoutMessage,
  catalogCommandTimeoutMs
} from "../catalog-command-timeout";
import {
  UtilityCommandTimeoutError,
  type UtilitySupervisor
} from "../supervisor";
import { rejectedResult, safeErrorDetails } from "./errors";

export async function handleManualRevisionCommands(
  { supervisor }: { supervisor: Pick<UtilitySupervisor, "requestCommand"> },
  command: CommandEnvelope
): Promise<CommandResult | undefined> {
  if (!command.type.startsWith("manualRevisions.")) return undefined;
  const method = command.type.slice(
    "manualRevisions.".length
  ) as keyof typeof ManualRevisionResults;
  try {
    const result = await supervisor.requestCommand(
      "core",
      command,
      catalogCommandTimeoutMs(command.type)
    );
    if (result.status === "rejected") return result;
    return {
      status: "accepted",
      requestId: command.id,
      payload: ManualRevisionResults[method].parse(result.payload)
    };
  } catch (error) {
    const timeout = error instanceof UtilityCommandTimeoutError;
    return rejectedResult(
      command.id,
      timeout
        ? "manual_revisions.command_timeout"
        : "manual_revisions.forward_failed",
      timeout
        ? catalogCommandTimeoutMessage(command.type)
        : "修改记录操作失败。",
      safeErrorDetails(error)
    );
  }
}
