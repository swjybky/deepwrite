import {
  createEnvelope,
  createShortWorkspaceContentRevision as revision,
  type WorkspaceEditorMutationEventEnvelope
} from "@deepwrite/contracts";
import { describe, expect, it, vi } from "vitest";
import { effectScope, ref } from "vue";
import { useWritingContextCoordinator } from "./useWritingContextCoordinator";
import {
  BOOK_ID,
  DOCUMENT_ID,
  INITIAL_CONTENT,
  RUN_ID,
  SESSION_ID,
  createFixture,
  mutationEvent,
  renameEvent,
  savedDocument
} from "./useProposalCoordinator.short-script.test-support";

describe("short/script agent direct document writes", () => {
  it.each(["short", "script"] as const)(
    "reviews and saves %s length targets through the existing document pair",
    async (type) => {
      const fixture = createFixture(type, { holdFirstSave: false });
      const event = renameEvent("length", "第一节", 1);
      const target = event.payload.mutationTarget;
      if (target?.kind !== "expert-draft-section-rename")
        throw new Error("Expected a directory change");
      target.change = {
        field: "wordCountRequirement",
        before: "before",
        after: "after"
      };
      fixture.coordinator.stageAgentEditProposal(event);
      await fixture.coordinator.drain();
      expect(fixture.saveDocument).toHaveBeenCalledWith({
        bookId: BOOK_ID,
        documentId: DOCUMENT_ID,
        content: "",
        preserveCurrentContent: true,
        draftSectionChange: target.change
      });
      expect(fixture.conversation.listEditProposals(RUN_ID)[0]).toMatchObject({
        status: "accepted",
        draftSectionRenameTarget: { change: target.change }
      });
      expect(fixture.documents.value[0]!.content).toBe(INITIAL_CONTENT);
      await fixture.coordinator.dispose();
    }
  );
  it.each([
    ["short", "短篇"],
    ["script", "剧本"]
  ] as const)(
    "%s serializes consecutive full-text writes even when a sibling's base is stale",
    async (bookType, _label) => {
      const fixture = createFixture(bookType);
      const firstText = "上一个子智能体写入的完整正文";
      const secondText = "下一个子智能体接着写入的最终完整正文";

      fixture.coordinator.stageAgentEditProposal(
        mutationEvent("tool-first", firstText, revision(INITIAL_CONTENT), 1)
      );
      await vi.waitFor(() =>
        expect(fixture.saveDocument).toHaveBeenCalledTimes(1)
      );

      // The second subagent edited its own snapshot of the original text.
      fixture.coordinator.stageAgentEditProposal(
        mutationEvent("tool-second", secondText, "another-stale-revision", 2)
      );

      const staged = fixture.conversation
        .listEditProposals(RUN_ID)
        .sort(
          (left, right) => (left.generation ?? 1) - (right.generation ?? 1)
        );
      expect(staged).toHaveLength(2);
      expect(staged[0]).toMatchObject({
        generation: 1,
        proposedText: firstText,
        status: "accepting"
      });
      expect(staged[1]).toMatchObject({
        generation: 2,
        predecessorProposalId: staged[0]!.id,
        proposedText: secondText,
        status: "pending"
      });
      expect(staged[1]).not.toHaveProperty("staleBase");
      expect(fixture.saveDocument).toHaveBeenCalledTimes(1);
      expect(fixture.markToolConflict).not.toHaveBeenCalled();

      const firstInput = fixture.saveDocument.mock.calls[0]![0];
      fixture.firstSave.resolve(savedDocument(firstInput, 8));
      await fixture.coordinator.drain();

      expect(fixture.saveDocument).toHaveBeenCalledTimes(2);
      // Each write expects exactly the text this window last saw on disk.
      expect(fixture.saveDocument.mock.calls.map(([input]) => input)).toEqual([
        {
          bookId: BOOK_ID,
          documentId: DOCUMENT_ID,
          content: firstText,
          versionOrigin: {
            sessionId: SESSION_ID,
            runId: RUN_ID,
            summary: "第 1 次写入正文"
          },
          baseRevision: revision(INITIAL_CONTENT)
        },
        {
          bookId: BOOK_ID,
          documentId: DOCUMENT_ID,
          content: secondText,
          versionOrigin: {
            sessionId: SESSION_ID,
            runId: RUN_ID,
            summary: "第 2 次写入正文"
          },
          baseRevision: revision(firstText)
        }
      ]);
      for (const [input] of fixture.saveDocument.mock.calls) {
        expect(input).not.toHaveProperty("force");
        expect(input).not.toHaveProperty("baseProjectRevision");
      }
      expect(fixture.documents.value[0]!.content).toBe(secondText);
      expect(
        fixture.conversation
          .listEditProposals(RUN_ID)
          .map((proposal) => proposal.status)
      ).toEqual(["accepted", "accepted"]);
      expect(fixture.markToolConflict).not.toHaveBeenCalled();
      expect(fixture.notifications.warning).not.toHaveBeenCalled();

      await fixture.coordinator.dispose();
    }
  );

  it.each([
    ["short", "短篇"],
    ["script", "剧本"]
  ] as const)(
    "%s preserves an earlier rename when the next subagent writes body text",
    async (bookType, _label) => {
      const fixture = createFixture(bookType);
      const renamedTitle =
        bookType === "short" ? "改名后的章节" : "改名后的剧集";
      const nextText = "下一个子智能体写入的正文";

      fixture.coordinator.stageAgentEditProposal(
        renameEvent("tool-rename", renamedTitle, 1)
      );
      await vi.waitFor(() =>
        expect(fixture.saveDocument).toHaveBeenCalledTimes(1)
      );

      fixture.coordinator.stageAgentEditProposal(
        mutationEvent(
          "tool-body-after-rename",
          nextText,
          revision(INITIAL_CONTENT),
          2
        )
      );
      expect(fixture.saveDocument).toHaveBeenCalledTimes(1);

      const renameInput = fixture.saveDocument.mock.calls[0]![0];
      expect(renameInput).toEqual({
        bookId: BOOK_ID,
        documentId: DOCUMENT_ID,
        title: renamedTitle,
        content: "",
        preserveCurrentContent: true,
        force: true
      });
      fixture.firstSave.resolve(savedDocument(renameInput, 8, renamedTitle));
      await fixture.coordinator.drain();

      expect(fixture.saveDocument).toHaveBeenCalledTimes(2);
      expect(fixture.saveDocument.mock.calls[1]![0]).toEqual({
        bookId: BOOK_ID,
        documentId: DOCUMENT_ID,
        content: nextText,
        versionOrigin: {
          sessionId: SESSION_ID,
          runId: RUN_ID,
          summary: "第 2 次写入正文"
        },
        baseRevision: revision(INITIAL_CONTENT)
      });
      expect(fixture.saveDocument.mock.calls[1]![0]).not.toHaveProperty(
        "title"
      );
      expect(fixture.documents.value[0]).toMatchObject({
        title: renamedTitle,
        content: nextText
      });
      expect(fixture.markToolConflict).not.toHaveBeenCalled();

      await fixture.coordinator.dispose();
    }
  );

  it.each(
    (["short", "script"] as const).flatMap((bookType) =>
      (["complete", "accept-truncated", "discard-truncated"] as const).map(
        (scenario) => ({ bookType, scenario })
      )
    )
  )(
    "$bookType checks writing-context proposals at acceptance and discard ($scenario)",
    async ({ bookType, scenario }) => {
      const initialContext = `# ${bookType} 上下文\n\n保持冷峻句式。`;
      const proposedContext = `# ${bookType} 上下文\n\n保持冷峻句式。\n对话尽量少用修饰词。`;
      let diskContext = initialContext;
      const readWritingContext = vi.fn(
        async ({ bookId }: { bookId: string }) => ({
          bookId,
          workspaceType: bookType,
          content: diskContext,
          truncated: false
        })
      );
      const writeWritingContext = vi.fn(
        async (input: {
          bookId: string;
          content: string;
          expectedRevision?: string;
        }) => {
          if (
            input.expectedRevision !== undefined &&
            input.expectedRevision !== revision(diskContext)
          ) {
            throw Object.assign(new Error("conflict"), {
              code: "catalog.conflict"
            });
          }
          diskContext = input.content;
          return {
            bookId: input.bookId,
            workspaceType: bookType,
            content: input.content,
            truncated: false
          };
        }
      );

      const fixture = createFixture(bookType, {
        approvalMode: "request-approval",
        holdFirstSave: false,
        configure(ctx) {
          const baseCatalog = ctx.api()!.catalog;
          ctx.api = () =>
            ({
              catalog: {
                ...baseCatalog,
                readWritingContext,
                writeWritingContext
              }
            }) as unknown as ReturnType<typeof ctx.api>;
        }
      });

      const scope = effectScope();
      const panel = scope.run(() =>
        useWritingContextCoordinator({
          bookId: ref(BOOK_ID),
          api: () =>
            ({
              readWritingContext,
              writeWritingContext
            }) as never,
          notifications: { success: vi.fn(), error: vi.fn() }
        })
      )!;
      try {
        await vi.waitFor(() =>
          expect(panel.content.value).toBe(initialContext)
        );

        const event = createEnvelope(
          "workspace.editor_mutation",
          {
            sessionId: SESSION_ID,
            runId: RUN_ID,
            toolCallId: "tool-writing-context",
            workspaceId: BOOK_ID,
            stageId: "draft" as const,
            text: proposedContext,
            mutationTarget: { kind: "writing-context" as const },
            baseRevision: revision(initialContext),
            summary: "记住长期对话约束",
            runtime: {
              provider: "example-provider",
              model: "example-model",
              mode: "provider" as const
            }
          },
          {
            id: "event-writing-context-1",
            timestamp: "2026-08-30T00:00:01.000Z",
            context: {
              sessionId: SESSION_ID,
              runId: RUN_ID,
              resourceId: BOOK_ID
            }
          }
        ) as WorkspaceEditorMutationEventEnvelope;

        await fixture.coordinator.stageAgentEditProposal(event);
        const [staged] = fixture.conversation.listEditProposals(RUN_ID);
        expect(staged).toMatchObject({
          documentId: `writing-context:${BOOK_ID}`,
          title: "作品上下文（AGENTS.md）",
          writingContextTarget: { bookId: BOOK_ID },
          discardSnapshot: { beforeText: initialContext }
        });

        if (scenario === "accept-truncated")
          readWritingContext.mockResolvedValueOnce({
            bookId: BOOK_ID,
            workspaceType: bookType,
            content: initialContext,
            truncated: true
          });
        await fixture.coordinator.reviewAgentEdit({
          runId: RUN_ID,
          proposalId: staged!.id,
          decision: "accept"
        });
        await fixture.coordinator.drain();

        if (scenario === "accept-truncated") {
          expect(writeWritingContext).not.toHaveBeenCalled();
          expect(
            fixture.conversation.getEditProposal(RUN_ID, staged!.id)?.status
          ).toBe("conflict");
          return;
        }
        expect(writeWritingContext).toHaveBeenCalledWith({
          bookId: BOOK_ID,
          content: proposedContext,
          expectedRevision: revision(initialContext)
        });
        expect(panel.content.value).toBe(proposedContext);
        expect(
          fixture.conversation.getEditProposal(RUN_ID, staged!.id)?.status
        ).toBe("accepted");

        if (scenario === "discard-truncated")
          readWritingContext.mockResolvedValueOnce({
            bookId: BOOK_ID,
            workspaceType: bookType,
            content: proposedContext,
            truncated: true
          });
        await fixture.coordinator.discardAgentEdit({
          runId: RUN_ID,
          proposalId: staged!.id
        });
        if (scenario === "discard-truncated") {
          expect(writeWritingContext).toHaveBeenCalledTimes(1);
          expect(panel.content.value).toBe(proposedContext);
          return;
        }
        expect(writeWritingContext).toHaveBeenLastCalledWith({
          bookId: BOOK_ID,
          content: initialContext,
          expectedRevision: revision(proposedContext)
        });
        expect(panel.content.value).toBe(initialContext);
      } finally {
        scope.stop();
        await fixture.coordinator.dispose();
      }
    }
  );
});
