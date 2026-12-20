import { describe, expect, it, vi } from "vitest";
import {
  createShortWorkspaceContentRevision,
  type AgentRuntimeRef,
  type WeMediaWorkspaceSnapshot
} from "@deepwrite/contracts";
import { createExternalAgentWritingTools } from "./external-agent-writing-tools";
import type { AgentRunInput, AgentRuntimeEvent } from "./runtime-types";
import { article, articleRun } from "./wemedia.test-support";

function writingReader(
  workspace: WeMediaWorkspaceSnapshot
): NonNullable<AgentRunInput["writingCommandExecutor"]> {
  return async ({ id, type, payload }) => {
    expect(type).toBe("catalog.readWritingWorkspace");
    expect(payload).toMatchObject({
      bookType: "wemedia",
      bookId: workspace.id
    });
    const { query } = payload;
    const accepted = { status: "accepted" as const, requestId: id };
    if (query.mode === "index") {
      return {
        ...accepted,
        payload: {
          mode: "index",
          bookType: "wemedia",
          ...workspace
        }
      };
    }
    if (query.mode !== "file") throw new Error("Unexpected workspace query");
    const stage = workspace.stages.find((item) => item.id === query.documentId);
    if (!stage) throw new Error(`Missing stage ${query.documentId}`);
    const content = stage.content ?? "";
    const offset = query.offset ?? 0;
    const slice =
      query.limit === undefined
        ? content.slice(offset)
        : content.slice(offset, offset + query.limit);
    return {
      ...accepted,
      payload: {
        mode: "file",
        id: stage.id,
        revision: stage.revision,
        content: slice,
        length: content.length,
        characters: content.replace(/\s/gu, "").length
      }
    };
  };
}

describe("Antigravity WeMedia workspace proposals", () => {
  const workspace = article("第一段正文。\n第二段关键词。");
  const runtime: AgentRuntimeRef = {
    provider: "antigravity",
    model: "synthetic-model",
    mode: "provider"
  };
  const ids = { sessionId: "session_wemedia_ag", runId: "run_wemedia_ag" };
  const signal = new AbortController().signal;
  const input: AgentRunInput = {
    ...articleRun(workspace),
    ...ids,
    writingCommandExecutor: writingReader(workspace)
  };

  it("exposes list, read, search, edit, write, create, and delete tools", async () => {
    const events: AgentRuntimeEvent[] = [];
    const tools = createExternalAgentWritingTools(
      { ...input, writeApprovalMode: "auto-approve" },
      runtime,
      vi.fn(),
      (event) => events.push(event)
    );
    expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
      "create",
      "delete",
      "edit",
      "list",
      "read",
      "search",
      "write"
    ]);

    const listed = await tools.execute("list", "call_list", {}, signal);
    const listText = listed.content
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n");
    expect(listText).toContain('"activeStageId": "body"');
    expect(listText).toContain('"id": "stage_0"');

    const searched = await tools.execute(
      "search",
      "call_search",
      { kind: "stage", id: "body", query: "关键词" },
      signal
    );
    expect(
      searched.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n")
    ).toContain("第二段关键词。");

    await tools.execute(
      "write",
      "call_write",
      { kind: "stage", id: "body", append: "\n补充一段。" },
      signal
    );
    await tools.execute(
      "edit",
      "call_agents",
      { kind: "agents_md", append: "\n不要使用夸张标题。" },
      signal
    );

    const proposals = events.filter(
      (event) => event.type === "wemedia.workspace_mutation"
    );
    expect(proposals).toHaveLength(2);
    expect(proposals[0]!.payload.target).toMatchObject({
      kind: "wemedia-stage-mutation",
      stageId: "body",
      text: "第一段正文。\n第二段关键词。\n补充一段。"
    });
    expect(proposals[1]!.payload.target).toMatchObject({
      kind: "wemedia-writing-context-mutation",
      text: "尽量使用作者的第一人称叙述。\n不要使用夸张标题。"
    });
  });

  it("pauses for write approval and settles rejected create/delete proposals", async () => {
    const events: AgentRuntimeEvent[] = [];
    const review = vi.fn(async ({ toolCallId }: { toolCallId: string }) => ({
      ...ids,
      requestId: toolCallId,
      answers: [],
      writeApproval: {
        items: [
          {
            title: "自媒体阶段",
            status: "rejected" as const,
            toolCallIds: [toolCallId]
          }
        ]
      }
    }));
    const tools = createExternalAgentWritingTools(
      { ...input, writeApprovalMode: "request-approval" },
      runtime,
      review,
      (event) => events.push(event)
    );

    await tools.execute(
      "create",
      "call_create",
      {
        kind: "stage",
        title: "金句备选",
        description: "整理传播金句",
        content: "一句好标题。"
      },
      signal
    );
    await tools.execute(
      "delete",
      "call_delete",
      { kind: "stage", id: "stage_0" },
      signal
    );

    expect(review.mock.calls.map(([request]) => request)).toMatchObject([
      {
        source: "write_approval",
        writeApproval: { toolCallIds: ["call_create"] }
      },
      {
        source: "write_approval",
        writeApproval: { toolCallIds: ["call_delete"] }
      }
    ]);
    expect(
      events
        .filter((event) => event.type === "wemedia.workspace_mutation")
        .map((event) => event.payload.target)
    ).toMatchObject([
      {
        kind: "wemedia-stage-creation",
        title: "金句备选",
        content: "一句好标题。"
      },
      {
        kind: "wemedia-stage-deletion",
        stageId: "stage_0",
        baseRevision: createShortWorkspaceContentRevision("")
      }
    ]);

    // Because deletion of stage_0 was rejected and settled, stage_0 remains readable.
    const stageRead = await tools.execute(
      "read",
      "call_read_stage",
      { kind: "stage", id: "stage_0" },
      signal
    );
    expect(
      stageRead.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n")
    ).toContain("id=stage_0");
  });
});
