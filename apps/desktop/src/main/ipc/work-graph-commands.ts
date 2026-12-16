import {
  WorkGraphCommandEnvelopeSchema,
  WorkGraphResultSchemas,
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

export async function handleWorkGraphCommands(
  supervisor: Pick<UtilitySupervisor, "requestCommand">,
  command: CommandEnvelope,
  coordinator: Pick<
    import("../work-graphs/auto-update").WorkGraphAutoUpdateCoordinator,
    "trigger"
  >
): Promise<CommandResult | undefined> {
  if (!command.type.startsWith("workGraphs.")) return;
  try {
    const parsed = WorkGraphCommandEnvelopeSchema.parse(command);
    if (
      parsed.context.resourceId &&
      parsed.context.resourceId !== parsed.payload.book.projectId
    )
      throw new Error("Mismatched graph project");
    if (parsed.type === "workGraphs.triggerAutoUpdate") {
      return {
        status: "accepted",
        requestId: parsed.id,
        payload: WorkGraphResultSchemas[parsed.type].parse(
          await coordinator.trigger(parsed.payload)
        )
      };
    }
    const result = await supervisor.requestCommand(
      "core",
      parsed,
      catalogCommandTimeoutMs(parsed.type)
    );
    if (result.status === "rejected") return result;
    return {
      status: "accepted",
      requestId: parsed.id,
      payload: WorkGraphResultSchemas[parsed.type].parse(result.payload)
    };
  } catch (error) {
    const timeout = error instanceof UtilityCommandTimeoutError;
    return rejectedResult(
      command.id,
      timeout ? "work_graph.command_timeout" : "work_graph.forward_failed",
      timeout
        ? catalogCommandTimeoutMessage(command.type)
        : error instanceof Error
          ? error.message
          : "Graph operation failed",
      safeErrorDetails(error)
    );
  }
}
