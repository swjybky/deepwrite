import { ipcRenderer } from "electron";
import type { CommandEnvelope, CommandResult } from "@deepwrite/contracts";
import { IPC_COMMAND_CHANNEL } from "@deepwrite/contracts/preload";
import { createId } from "@deepwrite/shared";

export function browserId(prefix: string): string {
  return createId(prefix);
}

export async function invokeCommand<TPayload>(
  command: CommandEnvelope
): Promise<TPayload> {
  const expectedRequestId = command.id;
  const result = (await ipcRenderer.invoke(
    IPC_COMMAND_CHANNEL,
    command
  )) as CommandResult;
  if (
    !result ||
    typeof result !== "object" ||
    (result.status !== "accepted" && result.status !== "rejected") ||
    typeof result.requestId !== "string"
  ) {
    throw new Error("IPC returned an invalid command result.");
  }
  if (result.requestId !== expectedRequestId) {
    // Prefer the real rejection reason when main returned requestId "unknown"
    // (or another mismatched id) for an invalid/untrusted command.
    if (result.status === "rejected") {
      throw result.error;
    }
    throw new Error(
      `IPC result requestId does not match command id. expected=${expectedRequestId} actual=${result.requestId}`
    );
  }
  if (result.status === "rejected") {
    throw result.error;
  }
  return result.payload as TPayload;
}
