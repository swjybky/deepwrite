import type {
  BookTemplatesApi,
  CreateBookFromTemplate
} from "@deepwrite/contracts";
import { callCommand, callVoidCommand } from "./command";

export const bookTemplates: BookTemplatesApi = {
  list: () =>
    callCommand("bookTemplates.list", {}, undefined, "cmd_book_templates"),
  save: (input) =>
    callCommand("bookTemplates.save", input, undefined, "cmd_book_templates"),
  delete: (input) =>
    callVoidCommand(
      "bookTemplates.delete",
      input,
      undefined,
      "cmd_book_templates"
    )
};

export const createBookFromTemplate: CreateBookFromTemplate = (input) =>
  callCommand(
    "catalog.createBookFromTemplate",
    input,
    undefined,
    "cmd_book_templates"
  );
