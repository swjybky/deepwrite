import type { ConversationHistoryApi } from "@deepwrite/contracts";
import { callCommand } from "./command";

export const conversationHistory: ConversationHistoryApi = {
  mergeScopes: (input) =>
    callCommand(
      "rendererState.history.mergeScopes",
      input,
      undefined,
      "cmd_history"
    ),
  metadataDetail: (input) =>
    callCommand(
      "rendererState.history.metadataDetail",
      input,
      undefined,
      "cmd_history"
    ),
  stage: (input) =>
    callCommand("rendererState.history.stage", input, undefined, "cmd_history"),
  commit: (input) =>
    callCommand(
      "rendererState.history.commit",
      input,
      undefined,
      "cmd_history"
    ),
  list: (input) =>
    callCommand("rendererState.history.list", input, undefined, "cmd_history"),
  listArchived: (input) =>
    callCommand(
      "rendererState.history.listArchived",
      input,
      undefined,
      "cmd_history"
    ),
  purge: (input) =>
    callCommand("rendererState.history.purge", input, undefined, "cmd_history"),
  session: (input) =>
    callCommand(
      "rendererState.history.session",
      input,
      undefined,
      "cmd_history"
    ),
  messages: (input) =>
    callCommand(
      "rendererState.history.messages",
      input,
      undefined,
      "cmd_history"
    ),
  detail: (input) =>
    callCommand(
      "rendererState.history.detail",
      input,
      undefined,
      "cmd_history"
    ),
  turns: (input) =>
    callCommand("rendererState.history.turns", input, undefined, "cmd_history")
};
