import { describe, expect, it } from "vitest";
import {
  harness,
  ledgerDeleteEvent,
  proposalBase
} from "./useLongWorkspaceProposals.test-support";

describe("long ledger commit delete proposals", () => {
  it("enforces manual confirmation even under auto-approve mode and refuses adoptAutomaticApproval", async () => {
    const test = harness(true, "auto-approve");
    const event = ledgerDeleteEvent();

    expect(await test.controller.handleEvent(event)).toBe(true);
    expect(test.deleteLedgerCommit).not.toHaveBeenCalled();

    const [item] = test.controller.itemsForBook(proposalBase.bookId);
    expect(item?.approvalMode).toBe("request-approval");
    expect(item?.status).toBe("ready");

    await test.controller.adoptAutomaticApproval({
      sessionId: proposalBase.sessionId,
      runId: proposalBase.runId
    });
    expect(test.deleteLedgerCommit).not.toHaveBeenCalled();
    expect(
      test.controller.itemsForBook(proposalBase.bookId)[0]?.approvalMode
    ).toBe("request-approval");
  });

  it("deletes the latest ledger commit only after explicit user confirmation", async () => {
    const test = harness(true, "auto-approve");
    const event = ledgerDeleteEvent();
    await test.controller.handleEvent(event);

    await test.controller.approve(proposalBase.bookId, event.id);

    expect(test.deleteLedgerCommit).toHaveBeenCalledWith({
      bookId: proposalBase.bookId,
      commitId: "commit_latest"
    });
    expect(test.controller.itemsForBook(proposalBase.bookId)[0]?.status).toBe(
      "accepted"
    );
    expect(test.onApplied).toHaveBeenCalledWith(event);
    expect(test.notifications.success).toHaveBeenCalledOnce();
  });

  it("blocks confirmation when the latest commit changed before approval", async () => {
    const test = harness(true, "request-approval");
    const event = ledgerDeleteEvent({ commitId: "commit_older" });
    await test.controller.handleEvent(event);

    await test.controller.approve(proposalBase.bookId, event.id);

    expect(test.deleteLedgerCommit).not.toHaveBeenCalled();
    const [item] = test.controller.itemsForBook(proposalBase.bookId);
    expect(item?.status).toBe("error");
    expect(item?.errorRetryable).toBe(false);
    expect(test.notifications.error).toHaveBeenCalledOnce();
  });

  it("removes the card and reports rejection without deleting the ledger commit", async () => {
    const test = harness(true, "request-approval");
    const event = ledgerDeleteEvent();
    await test.controller.handleEvent(event);

    expect(test.controller.reject(proposalBase.bookId, event.id)).toBe(true);
    expect(test.deleteLedgerCommit).not.toHaveBeenCalled();
    expect(test.controller.itemsForBook(proposalBase.bookId)).toEqual([]);
    expect(test.onRejected).toHaveBeenCalledWith(event);
  });
});
