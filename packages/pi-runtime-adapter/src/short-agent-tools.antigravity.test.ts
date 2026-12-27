import { describe, expect, it, vi } from "vitest";
import {
  createShortWorkspaceContentRevision,
  type AgentRuntimeRef,
  type ShortWorkspaceSnapshot,
  type ScriptWorkspaceSnapshot
} from "@deepwrite/contracts";
import { createExternalAgentWritingTools } from "./external-agent-writing-tools";
import { screenplayWorkspace, scriptAgentProfile } from "./index.test-support";
import type { AgentRunInput, AgentRuntimeEvent } from "./runtime-types";
import type { WorkGraphToolBridge } from "./work-graph-tools";
import { experience, experienceExecutor } from "./manual-revision.test-support";
import { SHORT_WORKSPACE_TOOL_MANIFEST } from "./short-agent-tools";
import {
  resultText,
  shortProfile,
  shortWorkspace
} from "./short-agent-tools.test-support";

function writingReader(
  workspace: ShortWorkspaceSnapshot | ScriptWorkspaceSnapshot,
  bookType: "short" | "script"
): NonNullable<AgentRunInput["writingCommandExecutor"]> {
  return async ({ id, type, payload }) => {
    expect(type).toBe("catalog.readWritingWorkspace");
    expect(payload).toMatchObject({ bookType, bookId: workspace.id });
    const { query } = payload;
    const accepted = { status: "accepted" as const, requestId: id };
    if (query.mode === "index") {
      return {
        ...accepted,
        payload: {
          mode: "index",
          title: workspace.title,
          overview: { id: "character_design", title: "人物" },
          characterStructure:
            workspace.characterStructure?.format === "list"
              ? { format: "list", items: [] }
              : { format: "text" },
          plotStages: workspace.plotStages,
          sections: workspace.expertDraft.sections.map(
            ({ id, title, wordCountRequirement, body, characterState }) => ({
              id,
              title,
              wordCountRequirement,
              body: { id: body.documentId, title: body.title },
              characterState: {
                id: characterState.documentId,
                title: characterState.title
              }
            })
          ),
          createdSections: [],
          counts: []
        }
      };
    }
    if (query.mode !== "file") throw new Error("Unexpected workspace search");
    const file =
      query.documentId === "character_design"
        ? workspace.stages.find(
            ({ stageId }) => stageId === "character_design"
          )!
        : workspace.expertDraft.sections[0]!.body;
    const { revision, content } = file;
    return {
      ...accepted,
      payload: {
        mode: "file",
        id: query.documentId,
        revision,
        content,
        length: content.length,
        characters: content.length
      }
    };
  };
}

describe("Antigravity short workspace proposals", () => {
  const workspace = shortWorkspace("draft", { characterList: true });
  const runtime = {
    provider: "antigravity",
    model: "synthetic-model",
    mode: "provider"
  } as const;
  const ids = { sessionId: "session_short_ag", runId: "run_short_ag" };
  const signal = new AbortController().signal;
  const input: AgentRunInput = {
    ...ids,
    prompt: "整理作品目录",
    agentProfile: shortProfile(),
    workspaceContext: { shortWorkspace: workspace },
    writingCommandExecutor: writingReader(workspace, "short")
  };

  it("sends create and delete through review and discards rejected changes", async () => {
    const events: AgentRuntimeEvent[] = [];
    const review = vi.fn(async ({ toolCallId }: { toolCallId: string }) => ({
      ...ids,
      requestId: toolCallId,
      answers: [],
      writeApproval: {
        items: [
          {
            title: "目录",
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
      "new",
      {
        kind: "draft_section",
        meta: { title: "雾灯", after_id: "section-1" },
        content: "灯亮了。",
        state: "夜晚"
      },
      signal
    );
    await tools.execute(
      "delete",
      "remove",
      { kind: "draft_section", id: "section-2" },
      signal
    );
    expect(review.mock.calls.map(([request]) => request)).toMatchObject([
      { source: "write_approval", writeApproval: { toolCallIds: ["new"] } },
      { source: "write_approval", writeApproval: { toolCallIds: ["remove"] } }
    ]);
    expect(
      events
        .filter((event) => event.type === "workspace.editor_mutation")
        .map((event) => event.payload.mutationTarget)
    ).toMatchObject([
      {
        kind: "expert-draft-section-creation",
        afterSectionId: "section-1",
        sections: [
          {
            title: "雾灯",
            bodyContent: "灯亮了。",
            characterStateContent: "夜晚"
          }
        ]
      },
      { kind: "expert-draft-section-deletion", sectionId: "section-2" }
    ]);
    const listed = await tools.execute("list", "list", {}, signal);
    expect(listed.content[0]).toMatchObject({
      text: expect.stringContaining("第二节")
    });
    expect(listed.content[0]).not.toMatchObject({
      text: expect.stringContaining("雾灯")
    });
  });

  it("keeps the shared plot confirmation and restricts deletion to supported objects", async () => {
    const events: AgentRuntimeEvent[] = [];
    const decline = vi.fn(async () => ({
      ...ids,
      requestId: "plot",
      answers: []
    }));
    const tools = createExternalAgentWritingTools(
      { ...input, writeApprovalMode: "auto-approve" },
      runtime,
      decline,
      (event) => events.push(event)
    );
    await tools.execute(
      "create",
      "plot",
      { kind: "plot_stage", meta: { title: "尾声", description: "回收线索" } },
      signal
    );
    expect(decline).toHaveBeenCalledWith(
      expect.objectContaining({ source: "plot_structure_change" }),
      signal
    );
    await expect(
      tools.execute(
        "delete",
        "invalid",
        { kind: "plot_stage", id: "plot_design" },
        signal
      )
    ).rejects.toThrow("Invalid DeepWrite tool arguments");
    await tools.execute(
      "create",
      "card",
      { kind: "character", meta: { title: "林舟" }, content: "船长。" },
      signal
    );
    expect(
      events.filter((event) => event.type === "workspace.editor_mutation")
    ).toMatchObject([
      {
        payload: {
          mutationTarget: {
            kind: "character-structure",
            mutation: { type: "createItem", title: "林舟" },
            initialContent: "船长。"
          }
        }
      }
    ]);
  });

  it("mounts graph tools on the external main agent and reviews graph proposals", async () => {
    const graphBridge: WorkGraphToolBridge = {
      list: async () => ({ schemaVersion: 1, graphs: [] }),
      read: async () => null,
      create: async () => {
        throw new Error("graph creation should wait for approval");
      },
      applyPatch: async () => {
        throw new Error("graph patch should wait for approval");
      }
    };
    const events: AgentRuntimeEvent[] = [];
    const review = vi.fn(async ({ toolCallId }: { toolCallId: string }) => ({
      ...ids,
      requestId: toolCallId,
      answers: [],
      writeApproval: {
        items: [
          {
            title: "人物关系图",
            status: "rejected" as const,
            toolCallIds: [toolCallId]
          }
        ]
      }
    }));
    const tools = createExternalAgentWritingTools(
      {
        ...input,
        workGraphBridge: graphBridge,
        writeApprovalMode: "request-approval"
      },
      runtime,
      review,
      (event) => events.push(event)
    );

    expect(tools.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        "graph_list",
        "graph_read",
        "graph_propose_network",
        "graph_propose_map"
      ])
    );
    const listed = await tools.execute("graph_list", "list-graph", {}, signal);
    expect(JSON.stringify(listed.content[0])).toContain("graphs");
    await tools.execute(
      "graph_propose_network",
      "propose-graph",
      {
        kind: "character_relation",
        summary: "建立人物关系",
        nodes: [{ label: "甲", importance: 1 }]
      },
      signal
    );
    expect(review).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "write_approval",
        writeApproval: { toolCallIds: ["propose-graph"] }
      }),
      signal
    );
    expect(
      events.some(
        (event) =>
          event.type === "agent.tool_completed" &&
          event.payload.details?.kind === "work-graph-patch-proposal"
      )
    ).toBe(true);
  });
});

describe("External agent manual revisions", () => {
  const workspace = shortWorkspace("draft");
  const runtime = {
    provider: "codex",
    model: "synthetic-model",
    mode: "provider"
  } as const;
  const ids = { sessionId: "session_manual_ext", runId: "run_manual_ext" };
  const signal = new AbortController().signal;

  it("reads this book's experience and reviews distilled experience proposals", async () => {
    const events: AgentRuntimeEvent[] = [];
    const review = vi.fn(async ({ toolCallId }: { toolCallId: string }) => ({
      ...ids,
      requestId: toolCallId,
      answers: [],
      writeApproval: {
        items: [
          {
            title: "本书沉淀经验",
            status: "saved" as const,
            toolCallIds: [toolCallId]
          }
        ]
      }
    }));
    const tools = createExternalAgentWritingTools(
      {
        ...ids,
        prompt: "/基于修改记录精修正文",
        agentProfile: shortProfile(),
        workspaceContext: { shortWorkspace: workspace },
        writingCommandExecutor: writingReader(workspace, "short"),
        manualRevisionCommandExecutor: experienceExecutor,
        writeApprovalMode: "request-approval"
      },
      runtime,
      review,
      (event) => events.push(event)
    );

    expect(tools.tools.map((tool) => tool.name)).toContain(
      "propose_distilled_experience"
    );
    const read = await tools.execute(
      "read",
      "read-experience",
      { kind: "manual_revision", id: "experience" },
      signal
    );
    expect(JSON.stringify(read.content)).toContain("少用副词");
    await tools.execute(
      "propose_distilled_experience",
      "distill",
      { content: "少用副词，保留停顿。\n对白更短。", summary: "补充对白习惯" },
      signal
    );
    expect(review).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "write_approval",
        writeApproval: { toolCallIds: ["distill"] }
      }),
      signal
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "manual_revisions.experience_proposal",
        payload: expect.objectContaining({
          bookId: workspace.id,
          baseContent: "少用副词，保留停顿。",
          proposedContent: "少用副词，保留停顿。\n对白更短。"
        })
      })
    );
  });

  function experienceTools(
    writeApprovalMode: "auto-approve" | "request-approval",
    readExperience = () => experience
  ) {
    const events: AgentRuntimeEvent[] = [];
    const review = vi.fn(async ({ toolCallId }: { toolCallId: string }) => ({
      ...ids,
      requestId: toolCallId,
      answers: []
    }));
    const tools = createExternalAgentWritingTools(
      {
        ...ids,
        prompt: "补充本书经验",
        agentProfile: shortProfile(),
        workspaceContext: { shortWorkspace: workspace },
        writingCommandExecutor: writingReader(workspace, "short"),
        manualRevisionCommandExecutor: async (command) => ({
          status: "accepted",
          requestId: command.id,
          payload: { ...readExperience(), ...command.payload }
        }),
        writeApprovalMode
      },
      runtime,
      review,
      (event) => events.push(event)
    );
    let call = 0;
    return {
      tools,
      review,
      edit: (args: Record<string, unknown>, name = "edit") =>
        tools.execute(
          name,
          `edit_${++call}`,
          { kind: "manual_revision", id: "experience", ...args },
          signal
        ),
      proposed: () =>
        events.flatMap((event) =>
          event.type === "manual_revisions.experience_proposal"
            ? [event.payload.proposedContent]
            : []
        )
    };
  }

  it("edits the experience through the reviewed proposal and keeps records read-only", async () => {
    const { tools, review, edit, proposed } =
      experienceTools("request-approval");
    const schema = JSON.stringify(
      tools.tools.find(({ name }) => name === "edit")!.inputSchema
    );
    expect(schema).toContain("manual_revision");
    await edit({ append: "\n对白更短。" });
    await edit({
      replacements: [{ original_text: "少用副词", new_text: "不用副词" }]
    });
    await edit({
      insert: { anchor: "保留停顿。", position: "before", text: "句子要短，" }
    });
    // An older skill may still call the removed alias.
    await edit(
      { content: "全新经验。", overwrite_mode: "replace_all" },
      "write"
    );
    expect(proposed()).toEqual([
      "少用副词，保留停顿。\n对白更短。",
      "不用副词，保留停顿。",
      "少用副词，句子要短，保留停顿。",
      "全新经验。"
    ]);
    expect(review).toHaveBeenCalledTimes(4);

    await expect(edit({ id: "mr_0001", append: "改" })).rejects.toThrow("只读");
    await expect(edit({ content: "覆盖" })).rejects.toThrow("replace_all");
    await expect(
      edit({ content: "", overwrite_mode: "replace_all" })
    ).rejects.toThrow("清空");
    await expect(edit({ append: "a", content: "b" })).rejects.toThrow(
      "只能选择一种"
    );
    expect(proposed()).toHaveLength(4);
  });

  it("does not base an auto-approved experience edit on text that is still being replaced", async () => {
    let saved = experience;
    const { edit, proposed } = experienceTools("auto-approve", () => saved);
    await edit({ append: "一" });
    await expect(edit({ append: "二" })).rejects.toThrow("还没保存完成");
    saved = {
      ...experience,
      content: `${experience.content}一`,
      updatedAt: "2026-11-18T12:00:01.000Z"
    };
    await edit({ append: "二" });
    expect(proposed()).toEqual([
      `${experience.content}一`,
      `${experience.content}一二`
    ]);
  });

  it("leaves manual revision tools off without a book binding", () => {
    const tools = createExternalAgentWritingTools(
      {
        ...ids,
        prompt: "整理作品目录",
        agentProfile: shortProfile(),
        workspaceContext: { shortWorkspace: workspace },
        writingCommandExecutor: writingReader(workspace, "short")
      },
      runtime,
      vi.fn(),
      () => undefined
    );
    expect(tools.tools.map((tool) => tool.name)).not.toContain(
      "propose_distilled_experience"
    );
  });
});

describe("Antigravity script workspace tools", () => {
  it("reads and proposes edits through the authorized script workspace reader", async () => {
    const workspace = screenplayWorkspace();
    const episode = workspace.expertDraft.sections[0]!;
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
      writingCommandExecutor: writingReader(workspace, "script"),
      workspaceContext: { scriptWorkspace: workspace }
    };
    const tools = createExternalAgentWritingTools(
      input,
      runtime,
      requestUserInput,
      (event) => events.push(event)
    );
    expect(tools.tools.map(({ name }) => name).sort()).toEqual(
      [...SHORT_WORKSPACE_TOOL_MANIFEST.unified, "list", "search"].sort()
    );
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

  it.each(["short", "script"] as const)(
    "routes external agent AGENTS.md read/edit for %s through unified workspace proposal events",
    async (bookType) => {
      const workspace =
        bookType === "script"
          ? {
              ...screenplayWorkspace(),
              agentsMd: "# 剧本上下文\n\n每集开头保留环境定场。"
            }
          : {
              ...shortWorkspace("draft", { characterList: true }),
              agentsMd: "# 短篇上下文\n\n禁止空泛总结式结尾。"
            };
      const runtime: AgentRuntimeRef = {
        provider: "antigravity",
        model: "synthetic-model",
        mode: "provider"
      };
      const events: AgentRuntimeEvent[] = [];
      const requestUserInput = vi.fn(
        async ({ toolCallId }: { toolCallId: string }) => ({
          sessionId: `session_${bookType}_ctx`,
          runId: `run_${bookType}_ctx`,
          requestId: toolCallId,
          answers: [],
          writeApproval: {
            items: [
              {
                title: "作品上下文（AGENTS.md）",
                status: "saved" as const,
                toolCallIds: [toolCallId]
              }
            ]
          }
        })
      );
      const input: AgentRunInput = {
        runId: `run_${bookType}_ctx`,
        sessionId: `session_${bookType}_ctx`,
        prompt: "记住新的长期写作习惯",
        promptLocale: "zh-CN",
        writeApprovalMode: "request-approval",
        ...(bookType === "script"
          ? {
              scriptAgentProfile: scriptAgentProfile(),
              workspaceContext: {
                scriptWorkspace: workspace as ScriptWorkspaceSnapshot
              }
            }
          : {
              agentProfile: shortProfile(),
              workspaceContext: {
                shortWorkspace: workspace as ShortWorkspaceSnapshot
              }
            }),
        writingCommandExecutor: async ({ id, payload }) => {
          const accepted = { status: "accepted" as const, requestId: id };
          if (payload.query.mode === "index") {
            return {
              ...accepted,
              payload: {
                mode: "index",
                title: workspace.title,
                agentsMd: {
                  content: workspace.agentsMd!,
                  revision: createShortWorkspaceContentRevision(
                    workspace.agentsMd!
                  ),
                  truncated: false
                },
                overview: { id: "character_design", title: "人物" },
                characterStructure: { format: "text" },
                plotStages: workspace.plotStages,
                sections: workspace.expertDraft.sections.map(
                  ({
                    id: secId,
                    title,
                    wordCountRequirement,
                    body,
                    characterState
                  }) => ({
                    id: secId,
                    title,
                    wordCountRequirement,
                    body: { id: body.documentId, title: body.title },
                    characterState: {
                      id: characterState.documentId,
                      title: characterState.title
                    }
                  })
                ),
                createdSections: [],
                counts: []
              }
            };
          }
          if (
            payload.query.mode === "file" &&
            payload.query.documentId === "agents_md"
          ) {
            const content = workspace.agentsMd!;
            return {
              ...accepted,
              payload: {
                mode: "file",
                id: "agents_md",
                revision: createShortWorkspaceContentRevision(content),
                content,
                length: content.length,
                characters: content.length
              }
            };
          }
          throw new Error("Unexpected query");
        }
      };
      const tools = createExternalAgentWritingTools(
        input,
        runtime,
        requestUserInput,
        (event) => events.push(event)
      );
      const signal = new AbortController().signal;
      const readResult = await tools.execute(
        "read",
        "ag_ctx_read",
        { kind: "agents_md", id: "agents_md" },
        signal
      );
      expect(resultText({ ...readResult, details: undefined })).toContain(
        workspace.agentsMd!
      );
      await tools.execute(
        "edit",
        "ag_ctx_edit",
        {
          kind: "agents_md",
          id: "agents_md",
          append: "\n对白保持克制短句。",
          summary: "追加长期创作偏好"
        },
        signal
      );
      expect(requestUserInput).toHaveBeenCalledOnce();
      expect(
        events
          .filter((event) => event.type === "workspace.editor_mutation")
          .map((event) => event.payload.mutationTarget)
      ).toContainEqual({ kind: "writing-context" });
    }
  );

  it("defaults id to agents_md when omitted and unwraps stringified replacements for external tools", async () => {
    const workspace = {
      ...shortWorkspace(),
      agentsMd: "# 作品说明\n\n保持冷峻。"
    };
    const events: AgentRuntimeEvent[] = [];
    const tools = createExternalAgentWritingTools(
      {
        runId: "run_ag_ctx_alias",
        sessionId: "session_ag_ctx_alias",
        prompt: "修改作品说明",
        promptLocale: "zh-CN",
        writeApprovalMode: "auto-approve",
        agentProfile: shortProfile(),
        workspaceContext: { shortWorkspace: workspace },
        writingCommandExecutor: async (command) => {
          if (
            command.type === "catalog.readWritingWorkspace" &&
            command.payload.query.mode === "index"
          ) {
            return {
              status: "accepted" as const,
              requestId: command.id,
              payload: {
                mode: "index" as const,
                title: workspace.title,
                agentsMd: {
                  content: workspace.agentsMd,
                  revision: createShortWorkspaceContentRevision(
                    workspace.agentsMd
                  ),
                  truncated: false
                },
                overview: { id: "character_design", title: "人物" },
                characterStructure: { format: "text" as const },
                plotStages: workspace.plotStages,
                sections: workspace.expertDraft.sections.map(
                  ({
                    id: secId,
                    title,
                    wordCountRequirement,
                    body,
                    characterState
                  }) => ({
                    id: secId,
                    title,
                    wordCountRequirement,
                    body: { id: body.documentId, title: body.title },
                    characterState: {
                      id: characterState.documentId,
                      title: characterState.title
                    }
                  })
                ),
                createdSections: [],
                counts: []
              }
            };
          }
          if (
            command.type === "catalog.readWritingWorkspace" &&
            command.payload.query.mode === "file" &&
            command.payload.query.documentId === "agents_md"
          ) {
            return {
              status: "accepted" as const,
              requestId: command.id,
              payload: {
                mode: "file" as const,
                id: "agents_md",
                revision: createShortWorkspaceContentRevision(
                  workspace.agentsMd
                ),
                content: workspace.agentsMd,
                length: workspace.agentsMd.length,
                characters: workspace.agentsMd.length
              }
            };
          }
          throw new Error("Unexpected query");
        }
      },
      { provider: "antigravity", model: "synthetic", mode: "provider" },
      async () => ({
        runId: "run_ag_ctx_alias",
        sessionId: "session_ag_ctx_alias",
        requestId: "unused",
        answers: []
      }),
      (event) => events.push(event)
    );
    const signal = new AbortController().signal;
    const readResult = await tools.execute(
      "read",
      "read_no_id",
      { kind: "agents_md" },
      signal
    );
    expect(resultText({ ...readResult, details: undefined })).toContain(
      "保持冷峻。"
    );
    await tools.execute(
      "edit",
      "edit_stringified",
      {
        kind: "agents_md",
        replacements: JSON.stringify([
          { original_text: "保持冷峻。", new_text: "保持冷峻克制。" }
        ])
      },
      signal
    );
    expect(
      events.find((event) => event.type === "workspace.editor_mutation")
    ).toMatchObject({
      payload: {
        mutationTarget: { kind: "writing-context" },
        text: "# 作品说明\n\n保持冷峻克制。"
      }
    });
  });
});
