import { describe, expect, it, vi } from "vitest";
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

  it("keeps duplicate deletions as independent review calls across sessions and runs", async () => {
    const test = harness();
    const first = ledgerDeleteEvent();
    const second = ledgerDeleteEvent({
      id: "another_call",
      toolCallId: "another_tool"
    });
    const third = ledgerDeleteEvent({
      id: "another_session",
      sessionId: "session_other",
      runId: "run_other"
    });

    for (const event of [first, second, third]) {
      expect(await test.controller.handleEvent(event)).toBe(true);
    }
    expect(
      test.controller
        .itemsForBook(proposalBase.bookId)
        .map(({ event }) => event.id)
    ).toEqual([first.id, second.id, third.id]);
    expect(test.onRejected).not.toHaveBeenCalled();

    expect(test.controller.reject(proposalBase.bookId, second.id)).toBe(true);
    expect(test.onRejected).toHaveBeenCalledExactlyOnceWith(second);
    expect(
      test.controller
        .itemsForBook(proposalBase.bookId)
        .map(({ event }) => event.id)
    ).toEqual([first.id, third.id]);
    await test.controller.approve(proposalBase.bookId, first.id);
    expect(test.onApplied).toHaveBeenCalledExactlyOnceWith(first);
    expect(test.controller.itemsForBook(proposalBase.bookId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event: first, status: "accepted" }),
        expect.objectContaining({ event: third, status: "ready" })
      ])
    );
  });

  it("does not remove a submitting card when the same commit is proposed again", async () => {
    const test = harness();
    const first = ledgerDeleteEvent();
    const second = ledgerDeleteEvent({
      id: "second",
      toolCallId: "second_tool"
    });
    let finish!: (result: {
      bookId: string;
      deletedCommitId: string;
      chapterCardIds: string[];
    }) => void;
    test.deleteLedgerCommit.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    await test.controller.handleEvent(first);
    const saving = test.controller.approve(proposalBase.bookId, first.id);
    await vi.waitFor(() =>
      expect(test.deleteLedgerCommit).toHaveBeenCalledOnce()
    );
    expect(test.controller.itemsForBook(proposalBase.bookId)[0]?.status).toBe(
      "submitting"
    );

    await test.controller.handleEvent(second);
    expect(test.controller.reject(proposalBase.bookId, first.id)).toBe(false);
    expect(test.controller.itemsForBook(proposalBase.bookId)).toHaveLength(2);
    finish({
      bookId: proposalBase.bookId,
      deletedCommitId: "commit_latest",
      chapterCardIds: ["chapter_one"]
    });
    await saving;
    expect(test.controller.itemsForBook(proposalBase.bookId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event: first, status: "accepted" }),
        expect.objectContaining({ event: second, status: "ready" })
      ])
    );
    expect(test.onApplied).toHaveBeenCalledExactlyOnceWith(first);
  });
});
