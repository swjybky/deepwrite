import { describe, expect, it } from "vitest";
import type { AgentEditProposal } from "../types/conversation";
import { createLongProposalRecoveryFixture } from "./useProposalCoordinator.long-recovery.test-support";

function rename(index: number, type = "chapter.update") {
  return {
    id: `rename-${index}`,
    laneId: `rename-${index}`,
    longPlotDesignTarget: {
      bookId: "longbook_delete",
      batch: {
        updatedAt: "2026-01-01T00:00:00.000Z",
        operations: [
          type === "chapter.update"
            ? {
                type,
                id: `chapter_card${index}`,
                patch: { title: `第${index}章` }
              }
            : { type, id: `chapter_card${index}` }
        ],
        documentWrites: []
      }
    }
  } as unknown as Partial<AgentEditProposal>;
}

async function save(patches: Partial<AgentEditProposal>[], fail = 0) {
  const fixture = createLongProposalRecoveryFixture(patches);
  for (let index = 0; index < fail; index += 1)
    fixture.applyOperations.mockRejectedValueOnce(new Error("disk"));
  try {
    fixture.coordinator.resumeRecoveredAutomaticAgentEdits();
    await fixture.coordinator.drain();
    return {
      saves: fixture.applyOperations.mock.calls.map(
        ([input]) =>
          (input as unknown as { batch: { operations: { id: string }[] } })
            .batch.operations.length
      ),
      previews: fixture.previewOperations.mock.calls.length,
      status: patches.map(
        ({ id }) =>
          fixture.conversation.getEditProposal("run-long-delete", id!)?.status
      )
    };
  } finally {
    await fixture.coordinator.dispose();
  }
}

describe("saving many structure edits", () => {
  const renames = [1, 2, 3, 4].map((index) => rename(index));

  it("writes neighbouring renames once", async () => {
    expect(await save(renames)).toEqual({
      saves: [4],
      previews: 1,
      status: renames.map(() => "accepted")
    });
  });

  it("also joins renames whose preview was loaded for a manual review", async () => {
    const nothing = {
      impact: {
        createdEntityIds: [],
        updatedEntityIds: [],
        deletedEntityIds: [],
        createdFileIds: [],
        deletedFileIds: [],
        documentWriteProposalIds: []
      },
      entityChanges: [],
      relationshipChanges: [],
      fileIntents: [],
      ledgerRecordEdits: []
    };
    const previewed = renames.map(({ longPlotDesignTarget, ...patch }) => ({
      ...patch,
      longPlotDesignTarget: {
        ...longPlotDesignTarget!,
        expectedImpact: nothing
      }
    }));
    expect((await save(previewed)).saves).toEqual([4]);
  });

  it("falls back to single saves so one failure stays on its own card", async () => {
    expect(await save(renames, 2)).toEqual({
      saves: [4, 1, 1, 1, 1],
      previews: 5,
      status: ["error", "accepted", "accepted", "accepted"]
    });
  });

  it("saves new chapters together, but never rewritten text", async () => {
    const writes = (index: number, mode: string) => {
      const base = rename(index);
      const batch = base.longPlotDesignTarget!.batch as unknown as {
        documentWrites: unknown[];
      };
      batch.documentWrites = [
        {
          proposalId: `proposal_write${index}`,
          fileId: `file_text${index}`,
          mode,
          content: "正文",
          reason: "新建",
          updatedAt: "2026-01-01T00:00:00.000Z"
        }
      ];
      return base;
    };
    const result = await save([
      writes(1, "create"),
      writes(2, "create"),
      writes(3, "replace"),
      writes(4, "replace")
    ]);
    expect(result.saves).toEqual([2, 1, 1]);
    expect(result.status).toEqual(result.status.map(() => "accepted"));
  });

  it("keeps a deletion between renames separate, with its own restore point", async () => {
    const result = await save([
      rename(1),
      rename(2),
      rename(3, "chapter.delete"),
      rename(4),
      rename(5)
    ]);
    expect(result.saves).toEqual([2, 1, 2]);
    expect(result.status).toEqual(result.status.map(() => "accepted"));
  });
});
