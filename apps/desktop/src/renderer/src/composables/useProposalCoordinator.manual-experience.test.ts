import {
  createEnvelope,
  createShortWorkspaceContentRevision as revision,
  type ManualRevisionExperienceProposalEventEnvelope,
  MANUAL_REVISION_EXPERIENCE_PATH
} from "@deepwrite/contracts";
import { describe, expect, it, vi } from "vitest";
import { parseStoredEditProposal } from "./agent-conversation/parse-proposal";
import {
  BOOK_ID,
  INITIAL_CONTENT,
  NOW,
  RUN_ID,
  SESSION_ID,
  createFixture,
  mutationEvent
} from "./useProposalCoordinator.short-script.test-support";

function setup(
  approvalMode: "auto-approve" | "request-approval" = "request-approval",
  cancel = false
) {
  const writeExperience = vi.fn(async () => undefined);
  const updateMeta = vi
    .fn()
    .mockRejectedValueOnce(new Error("deleted"))
    .mockResolvedValue({});
  const refreshBookData = vi.fn(async () => {});
  const reset = vi.fn(async () => {});
  const beforeProposal = vi.fn(async () => (cancel ? null : { reset }));
  const library = vi.fn();
  const attachmentSources = new Map<string, string[]>();
  const fixture = createFixture("short", {
    approvalMode,
    holdFirstSave: false,
    configure(context) {
      const api = context.api()!;
      context.api = () => ({
        ...api,
        manualRevisions: {
          writeExperience,
          updateMeta
        } as unknown as typeof api.manualRevisions
      });
      context.catalog.applySavedLibraryEntry = library;
      context.manualUi = { refreshBookData, beforeProposal, attachmentSources };
    }
  });
  const event = createEnvelope(
    "manual_revisions.experience_proposal",
    {
      workspace: "short",
      bookId: BOOK_ID,
      sessionId: SESSION_ID,
      runId: RUN_ID,
      toolCallId: "call",
      title: "Distilled Experience",
      summary: "Style",
      baseContent: "Old",
      proposedContent: "New",
      baseUpdatedAt: NOW,
      sourceRecordIds: ["mr_gone", "mr_test"]
    },
    {
      id: "event",
      timestamp: NOW,
      context: { sessionId: SESSION_ID, runId: RUN_ID }
    }
  ) as ManualRevisionExperienceProposalEventEnvelope;
  const proposal = () => fixture.conversation.listEditProposals(RUN_ID)[0]!;
  return {
    ...fixture,
    attachmentSources,
    event,
    proposal,
    writeExperience,
    updateMeta,
    refreshBookData,
    beforeProposal,
    reset,
    library
  };
}
describe("manual revision experience proposal", () => {
  it("reviews, restores, saves an edited draft and links remaining sources", async () => {
    const f = setup();
    Object.assign(f.conversation.isBusy, { value: true });
    f.coordinator.stageManualExperienceProposal(f.event);
    expect(f.proposal()).toMatchObject({
      status: "pending",
      baseText: "Old",
      proposedText: "New",
      toolCallIds: ["call"],
      additions: 1,
      deletions: 1
    });
    expect(parseStoredEditProposal(f.proposal())).toEqual(f.proposal());
    expect(f.writeExperience).not.toHaveBeenCalled();
    await f.coordinator.reviewAgentEdit({
      runId: RUN_ID,
      proposalId: f.proposal().id,
      decision: "accept",
      editedText: "Edited"
    });
    await f.coordinator.drain();
    expect(f.writeExperience).toHaveBeenCalledWith({
      workspace: "short",
      bookId: BOOK_ID,
      content: "Edited",
      expectedUpdatedAt: NOW
    });
    expect(f.updateMeta).toHaveBeenCalledTimes(2);
    expect(f.updateMeta).toHaveBeenCalledWith({
      workspace: "short",
      bookId: BOOK_ID,
      recordId: "mr_test",
      appendAnalysisLink: {
        sessionId: SESSION_ID,
        experienceFile: MANUAL_REVISION_EXPERIENCE_PATH,
        analyzedAt: expect.any(String)
      }
    });
    expect(f.proposal()).toMatchObject({
      status: "accepted",
      userEditedText: "Edited"
    });
    expect(f.refreshBookData).toHaveBeenCalledOnce();
    expect(f.library).not.toHaveBeenCalled();
    expect(f.saveDocument).not.toHaveBeenCalled();
  });
  it("keeps newer experience when it changed after the proposal", async () => {
    const f = setup();
    f.writeExperience.mockRejectedValueOnce({
      code: "manual_revisions.experience_conflict",
      message: "changed"
    });
    f.coordinator.stageManualExperienceProposal(f.event);
    await f.coordinator.reviewAgentEdit({
      runId: RUN_ID,
      proposalId: f.proposal().id,
      decision: "accept"
    });
    await f.coordinator.drain();
    expect(f.proposal().status).toBe("conflict");
    expect(f.updateMeta).not.toHaveBeenCalled();
    expect(f.refreshBookData).not.toHaveBeenCalled();
  });
  it("expects no file when the proposal was based on none", async () => {
    const f = setup("auto-approve");
    delete f.event.payload.baseUpdatedAt;
    f.coordinator.stageManualExperienceProposal(f.event);
    await f.coordinator.drain();
    expect(f.writeExperience).toHaveBeenCalledWith(
      expect.objectContaining({ expectedUpdatedAt: null })
    );
  });
  it.each(["request-approval", "auto-approve"] as const)(
    "auto accepts once under %s with an explicit or frozen approval",
    async (mode) => {
      const f = setup(mode);
      f.event.payload.autoApprove = mode === "request-approval";
      f.coordinator.stageManualExperienceProposal(f.event);
      f.coordinator.stageManualExperienceProposal(f.event);
      await f.coordinator.drain();
      expect(f.writeExperience).toHaveBeenCalledOnce();
      expect(f.proposal().status).toBe("accepted");
    }
  );
  it("uses only the submitted attachment when the tool omits optional source ids", async () => {
    const f = setup("auto-approve");
    f.attachmentSources.set("attached", ["mr_test"]);
    f.attachmentSources.set("removed", ["mr_gone"]);
    f.event.payload.sourceRecordIds = [];
    f.conversation.messages.value.push({
      role: "user",
      id: "user",
      status: "completed",
      content: "Distill",
      createdAt: NOW,
      attachments: [
        {
          id: "attached",
          kind: "text",
          name: "Revision Records",
          size: 123,
          mediaType: "text/plain; source=manual-revision"
        }
      ]
    });
    f.coordinator.stageManualExperienceProposal(f.event);
    await f.coordinator.drain();
    expect(
      f.proposal().manualRevisionExperienceTarget?.sourceRecordIds
    ).toEqual(["mr_test"]);
  });
  it("ignores foreign runs and never writes on rejection", async () => {
    const f = setup();
    f.coordinator.stageManualExperienceProposal({
      ...f.event,
      payload: { ...f.event.payload, sessionId: "unrelated" }
    });
    expect(f.proposal()).toBeUndefined();
    f.coordinator.stageManualExperienceProposal(f.event);
    await f.coordinator.reviewAgentEdit({
      runId: RUN_ID,
      proposalId: f.proposal().id,
      decision: "reject"
    });
    expect(f.proposal().status).toBe("rejected");
    expect(f.writeExperience).not.toHaveBeenCalled();
  });
  it.each([true, false])(
    "gates queued manuscript writes and only resets after success (cancel=%s)",
    async (cancel) => {
      const f = setup("auto-approve", cancel);
      await f.coordinator.stageAgentEditProposal(
        mutationEvent("write", "new", revision(INITIAL_CONTENT), 1)
      );
      await f.coordinator.drain();
      expect(f.beforeProposal).toHaveBeenCalledOnce();
      expect(f.proposal().status).toBe(cancel ? "pending" : "accepted");
      expect(f.saveDocument).toHaveBeenCalledTimes(cancel ? 0 : 1);
      expect(f.reset).toHaveBeenCalledTimes(cancel ? 0 : 1);
    }
  );
});
