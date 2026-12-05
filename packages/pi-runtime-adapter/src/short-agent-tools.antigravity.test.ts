import { describe, expect, it, vi } from "vitest";
import {
  type AgentRuntimeRef,
  type CommandEnvelope,
  type CommandResult
} from "@deepwrite/contracts";
import { createExternalAgentWritingTools } from "./external-agent-writing-tools";
import { screenplayWorkspace, scriptAgentProfile } from "./index.test-support";
import type { AgentRunInput, AgentRuntimeEvent } from "./runtime-types";

describe("Antigravity script workspace tools", () => {
  it("reads and proposes edits through the authorized script workspace reader", async () => {
    const workspace = screenplayWorkspace();
    const episode = workspace.expertDraft.sections[0]!;
    const originalBody = episode.body.content;
    const writingCommandExecutor = vi.fn(
      async (command: CommandEnvelope): Promise<CommandResult> => {
        if (command.type !== "catalog.readWritingWorkspace") {
          throw new Error(`Unexpected command: ${command.type}`);
        }
        expect(command.payload.bookType).toBe("script");
        expect(command.payload.bookId).toBe(workspace.id);
        if (command.payload.query.mode === "index") {
          return {
            status: "accepted",
            requestId: command.id,
            payload: {
              mode: "index",
              title: workspace.title,
              overview: { id: "character_design", title: "人物" },
              characterStructure: { format: "text" },
              plotStages: workspace.plotStages,
              sections: workspace.expertDraft.sections.map((section) => ({
                id: section.id,
                title: section.title,
                wordCountRequirement: section.wordCountRequirement,
                body: {
                  id: section.body.documentId,
                  title: section.body.title
                },
                characterState: {
                  id: section.characterState.documentId,
                  title: section.characterState.title
                }
              })),
              createdSections: [],
              counts: []
            }
          };
        }
        return {
          status: "accepted",
          requestId: command.id,
          payload: {
            mode: "file",
            id: episode.body.documentId,
            revision: episode.body.revision,
            content: originalBody,
            length: originalBody.length,
            characters: originalBody.length
          }
        };
      }
    );
    const runtime: AgentRuntimeRef = {
      provider: "antigravity",
      model: "synthetic-model",
      mode: "provider"
    };
    const events: AgentRuntimeEvent[] = [];
    const requestUserInput = vi.fn(async () => ({
      sessionId: "session_script_ag",
      runId: "run_script_ag",
      requestId: "req_script_ag",
      answers: [],
      writeApproval: {
        items: [
          {
            title: episode.body.title,
            status: "saved" as const,
            toolCallIds: ["call_edit"]
          }
        ]
      }
    }));
    const input: AgentRunInput = {
      runId: "run_script_ag",
      sessionId: "session_script_ag",
      prompt: "修改第一集",
      promptLocale: "zh-CN",
      writeApprovalMode: "request-approval",
      scriptAgentProfile: scriptAgentProfile(),
      writingCommandExecutor,
      workspaceContext: { scriptWorkspace: workspace }
    };
    const tools = createExternalAgentWritingTools(
      input,
      runtime,
      requestUserInput,
      (event) => events.push(event)
    );
    expect(tools.tools.map(({ name }) => name)).toEqual([
      "list",
      "read",
      "search",
      "edit",
      "write"
    ]);
    const signal = new AbortController().signal;
    const listed = await tools.execute("list", "call_list", {}, signal);
    expect(listed.content[0]).toMatchObject({ type: "text" });
    await tools.execute(
      "read",
      "call_read",
      { kind: "draft_section", id: episode.id, document: "body" },
      signal
    );
    const edited = await tools.execute(
      "edit",
      "call_edit",
      {
        kind: "draft_section",
        id: episode.id,
        document: "body",
        overwrite_mode: "replace_all",
        content: "1. 内景 审讯室 - 夜\n△ 灯光闪烁。\n林深\n开始吧。",
        summary: "重写第一集开场"
      },
      signal
    );
    expect(requestUserInput).toHaveBeenCalledOnce();
    expect(
      events.some((event) => event.type === "workspace.editor_mutation")
    ).toBe(true);
    expect(edited.content[0]).toMatchObject({ type: "text" });
  });
});
