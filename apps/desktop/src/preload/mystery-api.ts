import type { DeepWriteApi } from "@deepwrite/contracts";
import { callCommand } from "./command";

export const mystery: NonNullable<DeepWriteApi["mystery"]> = {
  list: () => callCommand("mystery.list"),
  createBook: (input) => callCommand("mystery.createBook", input),
  open: (input) => callCommand("mystery.open", input),
  openExisting: () => callCommand("mystery.openExisting"),
  duplicateBook: (input) => callCommand("mystery.duplicateBook", input),
  rename: (input) => callCommand("mystery.rename", input),
  updateBindings: (input) => callCommand("mystery.updateBindings", input),
  getWorkspaceIndex: (input) => callCommand("mystery.getWorkspaceIndex", input),
  readDocument: (input) => callCommand("mystery.readDocument", input),
  writeDocument: (input) => callCommand("mystery.writeDocument", input),
  readAgentsMd: (input) => callCommand("mystery.readAgentsMd", input),
  writeAgentsMd: (input) => callCommand("mystery.writeAgentsMd", input),
  search: (input) => callCommand("mystery.search", input),
  previewOperations: (input) => callCommand("mystery.previewOperations", input),
  applyOperations: (input) => callCommand("mystery.applyOperations", input),
  restoreOperations: (input) => callCommand("mystery.restoreOperations", input),
  unregister: (input) => callCommand("mystery.unregister", input),
  delete: (input) => callCommand("mystery.delete", input),
  exportBundle: (input) => callCommand("mystery.exportBundle", input),
  listAgents: () => callCommand("mysteryAgents.list"),
  saveAgents: (input) => callCommand("mysteryAgents.save", input),
  resetAgents: (agentId) =>
    callCommand("mysteryAgents.reset", agentId ? { agentId } : {})
};
