import type { BookIdentityApi } from "@deepwrite/contracts";
import { callCommand, callVoidCommand } from "./command";

export const bookIdentity: BookIdentityApi = {
  get: (input) =>
    callCommand("bookIdentity.get", input, undefined, "cmd_book_identity"),
  inheritBook: (input) =>
    callCommand(
      "bookIdentity.inheritBook",
      input,
      undefined,
      "cmd_book_identity"
    ),
  addManualCandidate: (input) =>
    callCommand(
      "bookIdentity.addManualCandidate",
      input,
      undefined,
      "cmd_book_identity"
    ),
  updateCandidate: (input) =>
    callCommand(
      "bookIdentity.updateCandidate",
      input,
      undefined,
      "cmd_book_identity"
    ),
  adopt: (input) =>
    callCommand("bookIdentity.adopt", input, undefined, "cmd_book_identity"),
  clearAdoption: (input) =>
    callCommand(
      "bookIdentity.clearAdoption",
      input,
      undefined,
      "cmd_book_identity"
    ),
  deleteRound: (input) =>
    callCommand(
      "bookIdentity.deleteRound",
      input,
      undefined,
      "cmd_book_identity"
    ),
  pruneRounds: (input) =>
    callCommand(
      "bookIdentity.pruneRounds",
      input,
      undefined,
      "cmd_book_identity"
    ),
  renderCover: (input) =>
    callCommand(
      "bookIdentity.renderCover",
      input,
      undefined,
      "cmd_book_identity"
    ),
  cancelRender: (input) =>
    callVoidCommand(
      "bookIdentity.cancelRender",
      input,
      undefined,
      "cmd_book_identity"
    ),
  saveComposedCover: (input) =>
    callCommand(
      "bookIdentity.saveComposedCover",
      input,
      undefined,
      "cmd_book_identity"
    ),
  async exportCover(input) {
    const result = await callCommand<{ cancelled: boolean; path?: string }>(
      "bookIdentity.exportCover",
      input,
      undefined,
      "cmd_book_identity"
    );
    return {
      cancelled: result.cancelled,
      ...(result.path ? { path: result.path } : {})
    };
  }
};
