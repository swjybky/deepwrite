import { createPinia } from "pinia";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it } from "vitest";
import {
  provideConversationDisclosureState,
  useConversationDisclosure
} from "../composables/conversationDisclosureState";
import type { AgentEditProposal, ChatMessage } from "../types/conversation";
import type { ApprovalCardItem } from "./conversationToolPresentation";
import ConversationFileChangeSummary from "./ConversationFileChangeSummary.vue";

function proposal(
  name: string,
  patch: Partial<AgentEditProposal> = {}
): AgentEditProposal {
  const laneId = `run:book:draft:${name}`;
  return {
    id: laneId,
    laneId,
    generation: 1,
    approvalMode: "request-approval",
    runId: "run",
    workspaceId: "book",
    stageId: "draft",
    documentId: name,
    title: name,
    summary: `修改${name}`,
    status: "pending",
    toolCallIds: ["tool"],
    additions: 3,
    deletions: 1,
    hunks: [
      {
        oldStart: 1,
        oldLines: 1,
        newStart: 1,
        newLines: 1,
        lines: [
          { type: "deletion", text: "旧句子", oldLineNumber: 1 },
          { type: "addition", text: "新句子", newLineNumber: 1 }
        ]
      }
    ],
    createdAt: "2026-10-28T01:00:00.000Z",
    updatedAt: "2026-10-28T01:00:00.000Z",
    ...patch
  };
}

function edit(value: AgentEditProposal, remoteDevice?: string) {
  return {
    id: `edit:${value.id}`,
    type: "edit-proposal",
    createdAt: value.createdAt,
    toolCallIds: value.toolCallIds,
    canDiscard: false,
    proposal: value,
    ...(remoteDevice ? { remoteDevice } : {})
  } satisfies ApprovalCardItem;
}

async function render(
  approvals: ApprovalCardItem[],
  messageStatus: ChatMessage["status"] = "completed",
  allowLiveEditReview = false,
  openDetails: string[] = []
): Promise<string> {
  const Summary = {
    setup() {
      for (const id of openDetails)
        useConversationDisclosure(() => id).value = true;
      return () =>
        h(ConversationFileChangeSummary, {
          approvals,
          messageStatus,
          allowLiveEditReview,
          longWorkspaceIndex: null
        });
    }
  };
  const app = createSSRApp({
    setup() {
      provideConversationDisclosureState(() => "session");
      return () => h(Summary);
    }
  });
  app.use(createPinia());
  return await renderToString(app);
}

function rowHtml(html: string, key: string): string {
  const start = html.indexOf(`data-file-change-key="${key}"`);
  const end = html.indexOf("data-file-change-key=", start + 1);
  return html.slice(start, end < 0 ? undefined : end);
}

function reviewCard(html: string): string | undefined {
  return html.match(
    /<article class="edit-proposal-card[\s\S]*?<\/article>/
  )?.[0];
}

describe("ConversationFileChangeSummary", () => {
  it("stays visible and opens only the rows awaiting review", async () => {
    const html = await render([
      edit(proposal("第三章", { status: "accepted" })),
      edit(proposal("林晚"))
    ]);
    expect(html).toContain("修改了 2 个文件");
    expect(html).toContain("1 项待处理");
    expect(html).toContain("+6");
    const pending = rowHtml(html, "edit:run:book:draft:林晚");
    expect(pending).toContain('aria-expanded="true"');
    expect(pending).toContain("新句子");
    expect(pending).toContain("接受并保存");
    const accepted = rowHtml(html, "edit:run:book:draft:第三章");
    expect(accepted).toContain('aria-expanded="false"');
    expect(accepted).not.toContain("新句子");
    expect(accepted).toContain("跳转文件");
  });

  it("lists a fully saved turn without expanding any diff", async () => {
    const html = await render([
      edit(proposal("第一章", { status: "accepted" })),
      edit(proposal("第二章", { status: "accepted" }))
    ]);
    expect(html).toContain("已全部保存");
    for (const name of ["第一章", "第二章"]) {
      expect(rowHtml(html, `edit:run:book:draft:${name}`)).toContain(
        'aria-expanded="false"'
      );
    }
    expect(html).not.toContain("edit-proposal-footer");
  });

  it("summarizes rejected work without calling the turn saved", async () => {
    const html = await render([
      edit(proposal("第一章", { status: "accepted" })),
      edit(proposal("第二章", { status: "rejected" }))
    ]);
    expect(html).toContain("已保存 1 项，放弃 1 项");
  });

  it("folds long settled lists but never hides pending rows", async () => {
    const settled = Array.from({ length: 10 }, (_, index) =>
      edit(proposal(`第${index + 1}章`, { status: "accepted" }))
    );
    expect(await render(settled)).toContain("还有 4 个文件");
    const withPending = await render([...settled, edit(proposal("第十一章"))]);
    expect(withPending).not.toContain("还有");
    expect(withPending).toContain("第十一章");
  });

  it("counts repeated writes to one file once and offers earlier writes", async () => {
    const first = proposal("第四章", { status: "accepted", additions: 47 });
    const second = proposal("第四章", {
      id: `${first.laneId}:generation:2`,
      generation: 2,
      additions: 12
    });
    const html = await render([edit(first), edit(second)]);
    expect(html).toContain("修改了 1 个文件");
    expect(html).toContain("写入 2 次");
    expect(html).toContain("+59");
    expect(html).toContain("更早的写入（1）");
  });

  it("mounts only one earlier diff when a file's write history is expanded", async () => {
    const writes = Array.from({ length: 24 }, (_, index) => {
      const draft = proposal("第四章", {
        id: `write-${index + 1}`,
        status: "accepted"
      });
      delete draft.generation; // Older records rely on their position in the file's history.
      draft.hunks[0]!.lines[1]!.text = `修订稿 ${index + 1}。`;
      return edit(draft);
    });
    const rowKey = `edit:${writes[0]!.proposal.laneId}`;
    const html = await render(writes, "completed", false, [
      `file-change:${rowKey}`,
      `file-change-history:${rowKey}`
    ]);
    expect(html).toContain("更早的写入（23）");
    expect(html).toContain("第 23 次");
    expect(html).toContain("修订稿 24。");
    expect(html).toContain("修订稿 23。");
    expect(html.match(/class="edit-diff-content"/gu)).toHaveLength(2);
  });

  it("shows another device's proposals read-only", async () => {
    const html = await render([
      edit(proposal("第五章", { hunks: [] }), "手机")
    ]);
    expect(html).toContain("来自手机");
    expect(html).toContain("在手机上待审核");
    expect(html).not.toContain("接受并保存");
  });

  it.each(["auto-approve", "request-approval"] as const)(
    "offers the pending predecessor before its %s successor after a run error",
    async (approvalMode) => {
      const first = proposal("第四章", { approvalMode, summary: "第一稿审核" });
      const second = proposal("第四章", {
        id: `${first.id}:generation:2`,
        generation: 2,
        predecessorProposalId: first.id,
        approvalMode,
        summary: "第二稿审核"
      });
      const pending = await render([edit(second), edit(first)], "error");
      expect(pending).toContain("1 项待处理");
      expect(pending).toContain("第一稿审核");
      expect(pending).toContain("接受并保存");
      expect(pending).toContain(">拒绝<");
      expect(pending).not.toContain("待自动保存");

      const advanced = await render(
        [edit(second), edit({ ...first, status: "accepted" })],
        "error"
      );
      expect(advanced).toContain("第二稿审核");
      expect(advanced).toContain("接受并保存");
    }
  );

  it("keeps a live automatic write in progress and leaves its actions hidden", async () => {
    const html = await render(
      [edit(proposal("第四章", { approvalMode: "auto-approve" }))],
      "streaming",
      true
    );
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("edit-review-button");
    expect(html).not.toContain("1 项待处理");
  });

  it.each(["error", "completed"] as const)(
    "offers the unresolved predecessor for review after restoring a %s turn without generation numbers",
    async (messageStatus) => {
      const first = proposal("第七章", { id: "first", summary: "初稿待审" });
      const second = proposal("第七章", {
        id: "second",
        predecessorProposalId: first.id,
        summary: "二稿待审"
      });
      const third = proposal("第七章", {
        id: "third",
        predecessorProposalId: second.id,
        summary: "三稿待审"
      });
      for (const write of [first, second, third]) delete write.generation;
      for (const current of [first, second, third]) {
        const html = await render(
          [edit(third), edit(second), edit(first)],
          messageStatus
        );
        const card = reviewCard(html);
        expect(card).toContain(current.summary);
        expect(card).toContain("接受并保存");
        expect(card).toContain(">拒绝<");
        current.status = "accepted";
      }
    }
  );

  it.each(["error", "conflict"] as const)(
    "offers the %s predecessor's available actions before its dependent write",
    async (status) => {
      const first = proposal("第七章", { status, summary: "需处理的初稿" });
      const second = proposal("第七章", {
        id: "second",
        generation: 2,
        predecessorProposalId: first.id
      });
      const card = reviewCard(
        await render([edit(second), edit(first)], "error")
      );
      expect(card).toContain("需处理的初稿");
      expect(card).toContain(">拒绝<");
      if (status === "error") expect(card).toContain("is-accept");
      else expect(card).not.toContain("is-accept");
    }
  );

  it("offers an independent pending write even when an older write has a conflict", async () => {
    const first = proposal("第七章", { status: "conflict" });
    const independent = proposal("第七章", {
      id: "independent",
      generation: 2,
      summary: "独立修改"
    });
    const card = reviewCard(
      await render([edit(first), edit(independent)], "error")
    );
    expect(card).toContain("独立修改");
    expect(card).toContain("接受并保存");
  });

  it("counts changes instead of files when only structure changed", async () => {
    const html = await render([
      edit(
        proposal("第六章", {
          additions: 0,
          deletions: 0,
          hunks: [],
          status: "accepted",
          draftSectionDeletionTarget: { sectionId: "s6", title: "第六章" }
        })
      )
    ]);
    expect(html).toContain("本轮有 1 项修改");
    expect(html).toContain("删除");
    expect(html).not.toContain("file-change-stats");
  });

  it("offers one decision for several leftover reviews", async () => {
    const batch = await render([
      edit(proposal("第一章")),
      edit(proposal("第二章"))
    ]);
    expect(batch).toContain("全部接受");
    expect(batch).toContain("全部拒绝");

    const single = await render([
      edit(proposal("第一章")),
      edit(proposal("第二章", { status: "accepted" })),
      edit(proposal("第三章"), "另一台电脑")
    ]);
    expect(single).not.toContain("全部接受");
  });
});
