import { describe, expect, it } from "vitest";
import {
  characterWriteEvent,
  harness
} from "./useLongWorkspaceProposals.test-support";

describe("switching a waiting novel proposal to automatic saving", () => {
  it("saves the run's waiting items and leaves other runs to the user", async () => {
    const test = harness(true, "request-approval");
    const event = characterWriteEvent();
    await test.controller.handleEvent(event);
    const { sessionId, runId, bookId } = event.payload as {
      sessionId: string;
      runId: string;
      bookId: string;
    };

    await test.controller.adoptAutomaticApproval({
      sessionId,
      runId: "another-run"
    });
    expect(test.applyOperations).not.toHaveBeenCalled();

    await test.controller.adoptAutomaticApproval({ sessionId, runId });
    expect(test.applyOperations).toHaveBeenCalledOnce();
    expect(test.controller.itemsForBook(bookId)[0]?.status).toBe("accepted");
  });
});
