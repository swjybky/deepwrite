import {
  createEnvelope,
  type LibraryStructureProposalEventEnvelope
} from "@deepwrite/contracts";
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import {
  NOW,
  RUN_ID,
  SESSION_ID,
  createFixture
} from "./useProposalCoordinator.short-script.test-support";

function setup(approvalMode: "auto-approve" | "request-approval") {
  const applyLibraryStructure = vi.fn(async () => ({ applied: true }));
  const fixture = createFixture("short", {
    approvalMode,
    holdFirstSave: false,
    configure(context) {
      const api = context.api()!;
      context.api = () => ({
        ...api,
        catalog: {
          ...api.catalog,
          applyLibraryStructure:
            applyLibraryStructure as unknown as typeof api.catalog.applyLibraryStructure
        }
      });
    }
  });
  const activeRunId = ref<string | null>(RUN_ID);
  const runPausesForReview = vi.fn(() => false);
  Object.assign(fixture.conversation, { activeRunId, runPausesForReview });
  const stage = (call: string, summary: string) =>
    fixture.coordinator.stageLibraryStructureProposal(
      createEnvelope(
        "library.structure_proposal",
        {
          sessionId: SESSION_ID,
          runId: RUN_ID,
          toolCallId: call,
          plan: {
            domain: "material",
            requestId: `library-structure:${RUN_ID}`,
            operations: [{ action: "delete-library", id: "library" }],
            baseVersion: "a".repeat(64),
            summary
          },
          runtime: { mode: "local-faux", provider: "example", model: "fixture" }
        },
        {
          id: `event-${call}`,
          timestamp: NOW,
          context: { sessionId: SESSION_ID, runId: RUN_ID }
        }
      ) as unknown as LibraryStructureProposalEventEnvelope
    );
  const status = () =>
    fixture.conversation.listEditProposals(RUN_ID).map((item) => item.status);
  return {
    ...fixture,
    activeRunId,
    applyLibraryStructure,
    runPausesForReview,
    stage,
    status
  };
}

describe("library structure proposals", () => {
  it("saves the run's whole plan once it finishes in automatic mode", async () => {
    const f = setup("auto-approve");
    f.stage("one", "第一步");
    f.stage("two", "第一步和第二步");
    await f.coordinator.drain();
    expect(f.applyLibraryStructure).not.toHaveBeenCalled();

    f.activeRunId.value = null;
    f.coordinator.scheduleQueuedAgentEdits((queued) => queued.runId === RUN_ID);
    await f.coordinator.drain();
    expect(f.applyLibraryStructure).toHaveBeenCalledOnce();
    expect(f.applyLibraryStructure).toHaveBeenCalledWith(
      expect.objectContaining({ summary: "第一步和第二步" })
    );
    expect(f.status()).toEqual(["accepted"]);
  });

  it("saves at once when a run paused for review was switched to automatic", async () => {
    const f = setup("auto-approve");
    f.runPausesForReview.mockReturnValue(true);
    f.stage("one", "第一步");
    await f.coordinator.drain();
    expect(f.applyLibraryStructure).toHaveBeenCalledOnce();
  });

  it("waits for the user in review mode", async () => {
    const f = setup("request-approval");
    f.activeRunId.value = null;
    f.stage("one", "第一步");
    await f.coordinator.drain();
    expect(f.applyLibraryStructure).not.toHaveBeenCalled();
    expect(f.status()).toEqual(["pending"]);
  });
});
