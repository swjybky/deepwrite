import type { ManualRevisionsApi } from "@deepwrite/contracts";
import { callCommand } from "./command";

export const manualRevisions: ManualRevisionsApi = {
  getActive: (input) =>
    callCommand("manualRevisions.getActive", input, {
      resourceId: input.target.bookId
    }),
  start: (input) =>
    callCommand("manualRevisions.start", input, {
      resourceId: input.target.bookId
    }),
  discard: (input) =>
    callCommand("manualRevisions.discard", input, {
      resourceId: input.target.bookId
    }),
  save: (input) =>
    callCommand("manualRevisions.save", input, {
      resourceId: input.target.bookId
    }),
  list: (input) =>
    callCommand("manualRevisions.list", input, { resourceId: input.bookId }),
  read: (input) =>
    callCommand("manualRevisions.read", input, { resourceId: input.bookId }),
  updateMeta: (input) =>
    callCommand("manualRevisions.updateMeta", input, {
      resourceId: input.bookId
    }),
  delete: (input) =>
    callCommand("manualRevisions.delete", input, { resourceId: input.bookId }),
  clear: (input) =>
    callCommand("manualRevisions.clear", input, { resourceId: input.bookId }),
  pickShareFiles: () => callCommand("manualRevisions.pickShareFiles", {}),
  readExperience: (input) =>
    callCommand("manualRevisions.readExperience", input, {
      resourceId: input.bookId
    }),
  writeExperience: (input) =>
    callCommand("manualRevisions.writeExperience", input, {
      resourceId: input.bookId
    }),
  summarizeBooks: (input) =>
    callCommand("manualRevisions.summarizeBooks", input),
  exportRecords: (input) =>
    callCommand("manualRevisions.exportRecords", input, {
      resourceId: input.bookId
    }),
  publicRecords: (input) =>
    callCommand("manualRevisions.publicRecords", input, {
      resourceId: input.bookId
    }),
  importRecords: (input) =>
    callCommand("manualRevisions.importRecords", input, {
      resourceId: input.bookId
    })
};
