import { describe, expect, it, vi } from "vitest";
import type { DeepWriteApi } from "@deepwrite/contracts";
import { useAgentConversation } from "../useAgentConversation";
import type { AgentEditProposal } from "../../types/conversation";
import type { WorkspaceDocument } from "../../types/workspace";

function createTestApi() {
  const prompt = vi.fn(async (request: { sessionId: string }) => ({
    sessionId: request.sessionId,
    runId: "run-2",
    acceptedAt: "2026-01-01T00:00:02.000Z"
  }));
  const api = {
    session: {
      prompt,
      stop: vi.fn(async () => ({ stopped: true })),
      submitUserInput: vi.fn(async () => ({ accepted: true }))
    }
  } as unknown as DeepWriteApi;
  return { api, sendMessage: prompt };
}

function autoProposal(
  overrides: Partial<AgentEditProposal> = {}
): AgentEditProposal {
  return {
    id: "prop-auto-1",
    laneId: "run-1:book-1:draft:doc-1",
    generation: 1,
    approvalMode: "auto-approve",
    runId: "run-1",
    workspaceId: "book-1",
    stageId: "draft",
    documentId: "doc-1",
    title: "第一章",
    summary: "自动保存测试",
    status: "pending",
    baseRevision: "v1:1:a",
    proposedRevision: "v1:2:b",
    proposedText: "更新后正文",
    toolCallIds: ["tool-1"],
    additions: 1,
    deletions: 0,
    hunks: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides
  };
}

const activeDoc: WorkspaceDocument = {
  id: "doc-1",
  domain: "creation",
  workspaceId: "book-1",
  workspaceType: "short",
  stageId: "draft",
  eyebrow: "短篇",
  title: "第一章",
  path: ["短篇", "第一章"],
  content: "旧正文"
};

describe("auto-approve recovery and send unblocking", () => {
  it("notifies onRunFinished when a run ends by completion or stop", async () => {
    const { api, sendMessage } = createTestApi();
    sendMessage.mockImplementationOnce(async (request) => ({
      sessionId: request.sessionId,
      runId: "run-1",
      acceptedAt: "2026-01-01T00:00:00.000Z"
    }));
    const onRunFinished = vi.fn();
    const controller = useAgentConversation({
      api: () => api,
      onRunFinished
    });
    controller.draft.value = "写第一章";
    await controller.sendMessage(activeDoc, [activeDoc]);
    const sessionId = controller.sessionId.value;
    controller.handleEvent({
      id: "evt-done",
      type: "agent.message_completed",
      timestamp: "2026-01-01T00:00:01.000Z",
      payload: {
        sessionId,
        runId: "run-1",
        text: "完成"
      }
    } as unknown as Parameters<typeof controller.handleEvent>[0]);
    expect(onRunFinished).toHaveBeenCalledWith("run-1");
    controller.dispose();
  });

  it("drains recoverable auto-approve pending edits before sending a new message", async () => {
    const { api, sendMessage } = createTestApi();
    const onRecoverAutomaticEdits = vi.fn(async () => {
      controller.updateEditProposal("run-1", "prop-auto-1", {
        status: "accepted",
        proposedText: undefined
      });
    });
    const controller = useAgentConversation({
      api: () => api,
      onRecoverAutomaticEdits
    });
    controller.messages.value = [
      {
        id: "msg-user-1",
        role: "user",
        content: "写第一章",
        createdAt: "2026-01-01T00:00:00.000Z"
      },
      {
        id: "msg-assistant-1",
        role: "assistant",
        runId: "run-1",
        content: "已修改第一章",
        status: "completed",
        createdAt: "2026-01-01T00:00:01.000Z"
      }
    ];
    controller.upsertEditProposal("run-1", autoProposal());
    controller.draft.value = "继续写第二章";

    expect(controller.hasPendingEditReview.value).toBe(true);
    expect(controller.canSend.value).toBe(true);

    await controller.sendMessage(activeDoc, [activeDoc]);

    expect(onRecoverAutomaticEdits).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(controller.hasPendingEditReview.value).toBe(false);
    controller.dispose();
  });

  it("keeps blocking and preserves draft if recovery leaves a stale-base proposal pending", async () => {
    const { api, sendMessage } = createTestApi();
    const onContextWarning = vi.fn();
    const onRecoverAutomaticEdits = vi.fn(async () => {
      controller.updateEditProposal("run-1", "prop-auto-1", {
        staleBase: {
          detectedAt: "2026-01-01T00:00:02.000Z",
          currentRevision: "v1:9:z"
        }
      });
    });
    const controller = useAgentConversation({
      api: () => api,
      onRecoverAutomaticEdits,
      onContextWarning
    });
    controller.messages.value = [
      {
        id: "msg-assistant-1",
        role: "assistant",
        runId: "run-1",
        content: "已修改第一章",
        status: "completed",
        createdAt: "2026-01-01T00:00:01.000Z"
      }
    ];
    controller.upsertEditProposal("run-1", autoProposal());
    controller.draft.value = "继续写第二章";

    await controller.sendMessage(activeDoc, [activeDoc]);

    expect(onRecoverAutomaticEdits).toHaveBeenCalledTimes(1);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(controller.draft.value).toBe("继续写第二章");
    expect(controller.canSend.value).toBe(false);
    expect(onContextWarning).toHaveBeenCalledTimes(1);
    controller.dispose();
  });
});
