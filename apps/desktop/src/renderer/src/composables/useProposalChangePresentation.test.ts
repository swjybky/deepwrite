import { shallowRef } from "vue";
import { describe, expect, it } from "vitest";
import type { AgentEditProposal } from "../types/conversation";
import { longWorkspaceScaleFixture } from "../utils/longWorkspaceScale.test-support";
import { useProposalChangePresentation } from "./useProposalChangePresentation";

describe("the comparison shown on a rename card", () => {
  it("keeps the old and new title after the save refreshed the book", () => {
    const { index } = longWorkspaceScaleFixture(1);
    const chapter = index.plot.chapterCards[0]!;
    const book = shallowRef(index);
    const proposal = shallowRef({
      id: "rename",
      status: "pending",
      hunks: [],
      longPlotDesignTarget: {
        bookId: index.bookId,
        batch: {
          updatedAt: index.updatedAt,
          operations: [
            {
              type: "chapter.update",
              id: chapter.id,
              patch: { title: "新的标题" }
            }
          ],
          documentWrites: []
        }
      }
    } as unknown as AgentEditProposal);
    const presentation = useProposalChangePresentation(
      () => proposal.value,
      () => book.value,
      () => []
    );
    const shown = () => presentation.value.rows.map(({ value }) => value);

    // Someone else renames it first: a waiting card follows the book.
    book.value = structuredClone(index);
    book.value.plot.chapterCards[0]!.title = "中间标题";
    const comparison = shown();
    expect(comparison).toHaveLength(1);
    expect(comparison[0]).toContain("中间标题");
    expect(comparison[0]).toContain("新的标题");

    proposal.value = { ...proposal.value, status: "accepting" };
    book.value = structuredClone(index);
    book.value.plot.chapterCards[0]!.title = "新的标题";
    expect(shown()).toEqual(comparison);
    proposal.value = { ...proposal.value, status: "accepted" };
    expect(shown()).toEqual(comparison);
  });
});
