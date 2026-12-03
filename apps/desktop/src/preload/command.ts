import type { CommandEnvelope } from "@deepwrite/contracts";
import {
  createEnvelope,
  type PreloadEnvelopeContext
} from "@deepwrite/contracts/preload";
import { browserId, invokeCommand } from "./invoke";

type CommandContext = Omit<PreloadEnvelopeContext, "correlationId">;

export function callCommand<TResult = unknown>(
  type: CommandEnvelope["type"],
  payload: unknown = {},
  context?: CommandContext,
  idPrefix = `cmd_${type.replace(/\./g, "_")}`
): Promise<TResult> {
  const id = browserId(idPrefix);
  return invokeCommand<TResult>(
    createEnvelope(type, payload, {
      id,
      correlationId: id,
      ...(context ? { context } : {})
    }) as CommandEnvelope
  );
}

export async function callVoidCommand(
  type: CommandEnvelope["type"],
  payload: unknown = {},
  context?: CommandContext,
  idPrefix?: string
): Promise<void> {
  await callCommand<unknown>(type, payload, context, idPrefix);
}
