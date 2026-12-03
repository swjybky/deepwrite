import type {
  ChatAssistantProjectRef,
  CommandEnvelope
} from "@deepwrite/contracts";
import {
  sendCoreCommand,
  type CoreCommandExecutor
} from "../../main/core-client";

export type IdentityCore = CoreCommandExecutor;

export function identityCore(
  core: IdentityCore,
  type: CommandEnvelope["type"],
  payload: unknown,
  book: ChatAssistantProjectRef
): Promise<unknown> {
  return sendCoreCommand(core, {
    idPrefix: "cmd_book_identity_core",
    type,
    payload,
    resourceId: book.projectId
  });
}
