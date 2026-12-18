import { effectScope, ref } from "vue";
import {
  createEnvelope,
  DEFAULT_WEMEDIA_STAGES,
  createShortWorkspaceContentRevision as revision,
  type WeMediaMutationTarget,
  type WeMediaWorkspaceMutationEventEnvelope,
  type MutateWeMediaStagesInput,
  type WeMediaBook,
  type SaveDocumentInput
} from "@deepwrite/contracts";
import { describe, it, expect, vi, afterEach } from "vitest";
import { useWritingContextCoordinator } from "./useWritingContextCoordinator";
import {
  BOOK_ID,
  RUN_ID,
  SESSION_ID,
  createFixture,
  savedDocument
} from "./useProposalCoordinator.short-script.test-support";
import { parseStoredEditProposal } from "./agent-conversation/parse-proposal";
import {
  settlementStatus,
  toSettlement
} from "./agent-conversation/proposal-settlements";

const create = {
  kind: "wemedia-stage-creation",
  stageId: "stage_notes",
  title: "Notes",
  description: "Sources",
  content: "one"
} as const;
const edit = (beforeText: string, text: string, stageId = "body") => ({
  kind: "wemedia-stage-mutation" as const,
  stageId,
  title: "Draft",
  beforeText,
  text,
  baseRevision: revision(beforeText)
});
const remove = {
  kind: "wemedia-stage-deletion",
  stageId: create.stageId,
  title: "Notes",
  baseRevision: revision("one"),
  deletedText: "one"
} as const;
const active: ReturnType<typeof createFixture>[] = [];
afterEach(async () => {
  for (const f of active.splice(0)) await f.coordinator.dispose();
});
function setup(auto = false) {
  const book = {
    id: BOOK_ID,
    bookType: "wemedia",
    projectRevision: 7,
    stages: DEFAULT_WEMEDIA_STAGES.map((s) => ({ ...s }))
  } as WeMediaBook;
  const mutate = vi.fn(async (input: MutateWeMediaStagesInput) => {
    const m = input.mutation;
    if (m.action === "create")
      book.stages.push({
        id: m.stageId!,
        role: "custom",
        builtin: false,
        enabled: true,
        title: m.title,
        description: m.description
      });
    book.projectRevision!++;
    return book;
  });
  const save = vi.fn(async (input: SaveDocumentInput) =>
    savedDocument(input, ++book.projectRevision!)
  );
  const read = vi.fn(async () => ({ revision: revision("one") }));
  let contextContent = "# 自媒体上下文\n\n保留原始语气。";
  const readWritingContext = vi.fn(async () => ({
    bookId: BOOK_ID,
    workspaceType: "wemedia" as const,
    content: contextContent,
    truncated: false
  }));
  const writeWritingContext = vi.fn(
    async (input: {
      bookId: string;
      content: string;
      expectedRevision?: string;
    }) => {
      if (
        input.expectedRevision !== undefined &&
        input.expectedRevision !== revision(contextContent)
      ) {
        throw Object.assign(new Error("conflict"), {
          code: "catalog.conflict"
        });
      }
      contextContent = input.content;
      return {
        bookId: input.bookId,
        workspaceType: "wemedia" as const,
        content: input.content,
        truncated: false
      };
    }
  );
  const f = createFixture("short", {
    approvalMode: auto ? "auto-approve" : "request-approval",
    configure(ctx) {
      ctx.catalog.catalogBook = () => book;
      ctx.api = () =>
        ({
          catalog: {
            saveDocument: save,
            mutateWeMediaStages: mutate,
            readDocument: read,
            readWritingContext,
            writeWritingContext
          }
        }) as unknown as ReturnType<typeof ctx.api>;
    }
  });
  active.push(f);
  let number = 0;
  function stage(target: WeMediaMutationTarget) {
    number++;
    const event = createEnvelope(
      "wemedia.workspace_mutation",
      {
        sessionId: SESSION_ID,
        runId: RUN_ID,
        workspaceId: BOOK_ID,
        baseProjectRevision: 7,
        target,
        summary: "Review",
        toolCallId: "subrun_1:" + number,
        runtime: { provider: "test", model: "test", mode: "provider" }
      },
      {
        id: "event-" + number,
        timestamp: "2026-08-30T00:00:0" + number + ".000Z",
        context: { sessionId: SESSION_ID, runId: RUN_ID, resourceId: BOOK_ID }
      }
    ) as WeMediaWorkspaceMutationEventEnvelope;
    f.coordinator.stageWeMediaWorkspaceProposal(event);
    f.coordinator.stageWeMediaWorkspaceProposal(event);
  }
  const proposals = () => f.conversation.listEditProposals(RUN_ID);
  async function review(
    index: number,
    decision: "accept" | "reject" = "accept",
    editedText?: string
  ) {
    await f.coordinator.reviewAgentEdit({
      runId: RUN_ID,
      proposalId: proposals()[index]!.id,
      decision,
      ...(editedText === undefined ? {} : { editedText })
    });
    await f.coordinator.drain();
    return proposals()[index]!;
  }
  return {
    ...f,
    stage,
    proposals,
    review,
    save,
    mutate,
    read,
    readWritingContext,
    writeWritingContext,
    setDiskContext: (next: string) => {
      contextContent = next;
    }
  };
}
describe("article proposal lifecycle", () => {
  it("coalesces text while preserving the first baseline, user edit and subrun identities", async () => {
    const f = setup();
    f.stage(edit("one", "two"));
    f.stage(edit("two", "three"));
    expect(f.proposals()).toHaveLength(1);
    const pending = f.proposals()[0]!;
    expect(
      parseStoredEditProposal(JSON.parse(JSON.stringify(pending)))
    ).toMatchObject({
      wemediaMutationTarget: edit("one", "three"),
      wemediaBaseProjectRevision: 7,
      documentId: "catalog:book-document:" + BOOK_ID + ":body",
      toolCallIds: ["subrun_1:1", "subrun_1:2"]
    });
    const result = await f.review(0, "accept", "mine");
    expect(f.save).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: "body",
        baseRevision: revision("one"),
        content: "mine"
      })
    );
    expect(settlementStatus(result)).toBe("saved");
    expect(result.userEditedText).toBe("mine");
    expect(toSettlement(result, "saved").detail).toBeTruthy();
  });
  it("chains creation, text, metadata, move and deletion revisions", async () => {
    const f = setup();
    f.stage(create);
    f.stage({
      ...edit("one", "new", create.stageId),
      meta: { title: "Renamed", move: "up" }
    });
    f.stage({ ...remove, deletedText: "new", baseRevision: revision("new") });
    f.read.mockResolvedValueOnce({ revision: revision("new") });
    for (let i = 0; i < 3; i++)
      expect((await f.review(i)).status).toBe("accepted");
    expect(
      f.mutate.mock.calls.map(([x]) => [
        x.mutation.action,
        x.baseProjectRevision
      ])
    ).toEqual([
      ["create", 7],
      ["update", 9],
      ["move", 10],
      ["delete", 11]
    ]);
    expect(f.mutate.mock.calls[1]![0].mutation).toMatchObject({
      title: "Renamed",
      description: "Sources"
    });
  });
  it("blocks writes dependent on a rejected creation", async () => {
    const f = setup();
    f.stage(create);
    f.stage(edit("one", "new", create.stageId));
    expect(settlementStatus(await f.review(0, "reject"))).toBe("rejected");
    expect(f.proposals()[1]!.status).toBe("conflict");
    expect(f.save).not.toHaveBeenCalled();
    expect(f.mutate).not.toHaveBeenCalled();
  });
  it("automatically saves metadata alone without writing document content", async () => {
    const f = setup(true);
    f.stage({ ...edit("one", "one"), meta: { description: "Changed" } });
    await f.coordinator.drain();
    expect(f.proposals()[0]?.status).toBe("accepted");
    expect(f.save).not.toHaveBeenCalled();
    expect(f.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        mutation: expect.objectContaining({ action: "update", title: "正文" })
      })
    );
  });
  it("keeps user drafts and rejects builtin deletion", async () => {
    const f = setup();
    f.stage(edit("one", "two"));
    f.drafts.value[f.proposals()[0]!.documentId] = {
      title: "Draft",
      content: "mine",
      dirty: true
    };
    expect((await f.review(0)).status).toBe("conflict");
    expect(f.save).not.toHaveBeenCalled();
    f.stage({ ...remove, stageId: "topic" });
    expect((await f.review(1)).status).toBe("conflict");
    expect(f.mutate).not.toHaveBeenCalled();
  });
  it("rejects deletion after a later user edit", async () => {
    const f = setup();
    f.stage(create);
    await f.review(0);
    f.stage(remove);
    f.read.mockResolvedValueOnce({ revision: revision("external") });
    expect((await f.review(1)).status).toBe("conflict");
    expect(f.mutate).toHaveBeenCalledTimes(1);
  });

  it("persists wemedia writing-context proposals, refreshes open context panels, and rejects stale writes", async () => {
    const f = setup();
    const scope = effectScope();
    const panel = scope.run(() =>
      useWritingContextCoordinator({
        bookId: ref(BOOK_ID),
        api: () =>
          ({
            readWritingContext: f.readWritingContext,
            writeWritingContext: f.writeWritingContext
          }) as never,
        notifications: { success: vi.fn(), error: vi.fn() }
      })
    )!;
    try {
      await vi.waitFor(() =>
        expect(panel.content.value).toBe("# 自媒体上下文\n\n保留原始语气。")
      );
      const before = "# 自媒体上下文\n\n保留原始语气。";
      const next = "# 自媒体上下文\n\n首段直接抛结论。";
      f.stage({
        kind: "wemedia-writing-context-mutation",
        title: "作品上下文（AGENTS.md）",
        beforeText: before,
        text: next,
        baseRevision: revision(before)
      });
      expect(f.proposals()[0]).toMatchObject({
        documentId: `wemedia-context:${BOOK_ID}`,
        wemediaMutationTarget: { kind: "wemedia-writing-context-mutation" }
      });

      const accepted = await f.review(0, "accept");
      expect(accepted.status).toBe("accepted");
      expect(f.writeWritingContext).toHaveBeenCalledWith({
        bookId: BOOK_ID,
        content: next,
        expectedRevision: revision(before)
      });
      expect(panel.content.value).toBe(next);

      f.stage({
        kind: "wemedia-writing-context-mutation",
        title: "AGENTS.md",
        beforeText: next,
        text: "replacement",
        baseRevision: revision(next)
      });
      f.readWritingContext.mockResolvedValueOnce({
        bookId: BOOK_ID,
        workspaceType: "wemedia",
        content: next,
        truncated: true
      });
      expect((await f.review(1, "accept")).status).toBe("conflict");
      expect(f.writeWritingContext).toHaveBeenCalledTimes(1);
      f.setDiskContext("# 自媒体上下文\n\n用户手工改写了磁盘。");
      f.stage({
        kind: "wemedia-writing-context-mutation",
        title: "作品上下文（AGENTS.md）",
        beforeText: next,
        text: "# 过期追加",
        baseRevision: revision(next)
      });
      expect((await f.review(2, "accept")).status).toBe("conflict");
      expect(f.writeWritingContext).toHaveBeenCalledTimes(1);
    } finally {
      scope.stop();
    }
  });
});
