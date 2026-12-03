import type { ConversationExportApi } from "@deepwrite/contracts";
import { callCommand, callVoidCommand } from "./command";

export const conversationExport: ConversationExportApi = {
  begin: (input) =>
    callCommand(
      "conversationExport.begin",
      input,
      undefined,
      "cmd_conversation_export"
    ),
  append: (input) =>
    callCommand(
      "conversationExport.append",
      input,
      undefined,
      "cmd_conversation_export"
    ),
  finish: (input) =>
    callCommand(
      "conversationExport.finish",
      input,
      undefined,
      "cmd_conversation_export"
    ),
  cancel: (input) =>
    callVoidCommand(
      "conversationExport.cancel",
      input,
      undefined,
      "cmd_conversation_export"
    )
};
