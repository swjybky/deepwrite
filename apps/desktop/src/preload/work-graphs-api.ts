import type { WorkGraphsApi } from "@deepwrite/contracts";
import { callCommand } from "./command";
export const workGraphs: WorkGraphsApi = {
  list: (input) =>
    callCommand("workGraphs.list", input, { resourceId: input.book.projectId }),
  read: (input) =>
    callCommand("workGraphs.read", input, { resourceId: input.book.projectId }),
  create: (input) =>
    callCommand("workGraphs.create", input, {
      resourceId: input.book.projectId
    }),
  save: (input) =>
    callCommand("workGraphs.save", input, { resourceId: input.book.projectId }),
  applyPatch: (input) =>
    callCommand("workGraphs.applyPatch", input, {
      resourceId: input.book.projectId
    }),
  discardPendingPatch: (input) =>
    callCommand("workGraphs.discardPendingPatch", input, {
      resourceId: input.book.projectId
    }),
  rename: (input) =>
    callCommand("workGraphs.rename", input, {
      resourceId: input.book.projectId
    }),
  reorder: (input) =>
    callCommand("workGraphs.reorder", input, {
      resourceId: input.book.projectId
    }),
  delete: (input) =>
    callCommand("workGraphs.delete", input, {
      resourceId: input.book.projectId
    }),
  clearSuppressedKeys: (input) =>
    callCommand("workGraphs.clearSuppressedKeys", input, {
      resourceId: input.book.projectId
    }),
  updateSettings: (input) =>
    callCommand("workGraphs.updateSettings", input, {
      resourceId: input.book.projectId
    }),
  listHistory: (input) =>
    callCommand("workGraphs.listHistory", input, {
      resourceId: input.book.projectId
    }),
  restoreHistory: (input) =>
    callCommand("workGraphs.restoreHistory", input, {
      resourceId: input.book.projectId
    }),
  clearAll: (input) =>
    callCommand("workGraphs.clearAll", input, {
      resourceId: input.book.projectId
    }),
  triggerAutoUpdate: (input) =>
    callCommand("workGraphs.triggerAutoUpdate", input, {
      resourceId: input.book.projectId
    })
};
