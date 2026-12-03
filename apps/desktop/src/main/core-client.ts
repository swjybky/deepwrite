import {
  CommandEnvelopeSchema,
  createEnvelope,
  type CommandEnvelope,
  type CommandResult
} from "@deepwrite/contracts";
import { createId } from "@deepwrite/shared";

export type CoreCommandExecutor = (
  command: CommandEnvelope
) => Promise<CommandResult>;

export async function sendCoreCommand(
  core: CoreCommandExecutor,
  options: {
    idPrefix: string;
    type: CommandEnvelope["type"];
    payload: unknown;
    resourceId?: string;
    onRejected?: (
      error: Extract<CommandResult, { status: "rejected" }>["error"]
    ) => never;
  }
): Promise<unknown> {
  const id = createId(options.idPrefix);
  const result = await core(
    CommandEnvelopeSchema.parse(
      createEnvelope(options.type, options.payload, {
        id,
        correlationId: id,
        ...(options.resourceId
          ? { context: { resourceId: options.resourceId } }
          : {})
      })
    )
  );
  if (result.status === "rejected") {
    if (options.onRejected) {
      options.onRejected(result.error);
    }
    throw new Error(result.error.message);
  }
  return result.payload;
}
