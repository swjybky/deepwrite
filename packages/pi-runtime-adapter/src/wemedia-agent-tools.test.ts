import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WEMEDIA_SUBAGENTS,
  WRITING_CONTEXT_MAX_CHARACTERS,
  WeMediaWorkspaceMutationPayloadSchema,
  createShortWorkspaceContentRevision,
  type WritingReadCommand
} from "@deepwrite/contracts";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { resultText, toolByName } from "./short-agent-tools.test-support";
import {
  handoffRuntime,
  lastToolText
} from "./subagent-workspace-handoff.test-support";
import { runtimeConfig } from "./web-search/test-support";
import { article, articleRun } from "./wemedia.test-support";
import {
  buildWeMediaWorkspaceTools,
  createWeMediaWorkspaceToolSharedState,
  createWeMediaWritingReader,
  isWeMediaWorkspaceToolDetails,
  settleWeMediaMutations,
  type BuildWeMediaWorkspaceToolsInput
} from "./wemedia-agent-tools";
import { toRuntimeEvents } from "./event-mapping";
import {
  createWriteApprovalGate,
  isWriteProposalEvent
} from "./kernel/write-approval-gate";
import { DEEPWRITE_FAUX_RUNTIME } from "./faux-local";

function calls(tools: AgentTool[]) {
  let id = 0;
  return (
    name: string,
    args: Record<string, unknown>,
    callId = `call-${++id}`
  ) => toolByName(tools, name).execute(callId, args);
}
function setup(
  workspace = article(),
  options: Partial<BuildWeMediaWorkspaceToolsInput> = {}
) {
  const sharedState = createWeMediaWorkspaceToolSharedState(workspace);
  const tools = buildWeMediaWorkspaceTools({
    workspace,
    sharedState,
    ...options
  });
  return { tools, sharedState, call: calls(tools) };
}
const body = { kind: "stage", id: "body" };
const overwrite = { ...body, content: "重写", overwrite_mode: "replace_all" };
const create = {
  kind: "stage",
  title: "采访",
  description: "采访原文",
  content: "口述材料"
};
const directory = { kind: "workspace" };
function target({ details }: { details: unknown }) {
  if (!isWeMediaWorkspaceToolDetails(details))
    throw new Error("Expected a proposal");
  return details.target;
}

describe("WeMedia stage toolset", () => {
  it("reads a directory without bodies and grants only the reader a revision-bound full read until compaction", async () => {
    let compact = () => {};
    const workspace = article();
    const { call, sharedState } = setup(workspace, {
      onContextCompacted: (listener) => {
        compact = listener;
      }
    });
    const other = setup(workspace, { sharedState }).call;
    const index = resultText(await call("read", directory));
    expect(index).toContain("stage_0");
    expect(index).not.toContain("初稿。");
    await expect(call("edit", overwrite)).rejects.toThrow("完整 read");
    await call("read", { ...body, offset: 0, limit: 100 });
    await expect(call("edit", overwrite)).rejects.toThrow("完整 read");
    const read = resultText(await call("read", body));
    expect(read).toContain("初稿。");
    expect(read).toContain(createShortWorkspaceContentRevision("初稿。"));
    await expect(other("edit", overwrite)).rejects.toThrow("完整 read");
    await expect(call("edit", { ...body, content: "覆盖" })).rejects.toThrow(
      "replace_all"
    );
    compact();
    await expect(call("edit", overwrite)).rejects.toThrow("完整 read");
    await call("read", body);
    expect(target(await call("edit", overwrite))).toMatchObject({
      kind: "wemedia-stage-mutation",
      stageId: "body",
      beforeText: "初稿。",
      text: "重写"
    });
    await expect(call("edit", overwrite)).rejects.toThrow("完整 read");
  });

  it("requests bounded Core pages and never treats a slice or its overlay as a full read", async () => {
    const content = "甲".repeat(50000) + "尾页";
    const workspace = article(content);
    for (const stage of workspace.stages) delete stage.content;
    const input = articleRun(workspace);
    const execute = vi.fn(async (command: WritingReadCommand) => {
      const { bookType, bookId, query } = command.payload;
      expect(bookType).toBe("wemedia");
      expect(bookId).toBe(workspace.id);
      expect(command.type).toBe("catalog.readWritingWorkspace");
      expect(command.context).toMatchObject({
        resourceId: bookId,
        sessionId: "session",
        runId: "run"
      });
      const offset = query.mode === "file" ? (query.offset ?? 0) : 0;
      return {
        status: "accepted" as const,
        requestId: command.id,
        payload:
          query.mode === "index"
            ? {
                ...workspace,
                mode: "index" as const,
                bookType: "wemedia" as const
              }
            : {
                mode: "file" as const,
                id: "body",
                length: content.length,
                characters: content.length,
                revision: createShortWorkspaceContentRevision(content),
                content:
                  query.mode === "file" && query.limit
                    ? content.slice(offset, offset + query.limit)
                    : content
              }
      };
    });
    input.writingCommandExecutor = execute;
    const { call, sharedState } = setup(workspace, {
      writingReader: createWeMediaWritingReader(input, workspace.id)
    });
    const first = resultText(await call("read", body));
    expect(first).toContain("next_offset=50000");
    expect(first).not.toContain("尾页");
    expect(execute.mock.calls[1]![0].payload.query).toMatchObject({
      mode: "file",
      documentId: "body",
      offset: 0,
      limit: 50000
    });
    expect(
      resultText(await call("read", { ...body, offset: 50000 }))
    ).toContain("尾页");
    await expect(call("edit", overwrite)).rejects.toThrow("完整 read");
    await call("edit", { ...body, append: "补充" }, "pending");
    expect(
      resultText(await call("read", { ...body, offset: 50000 }))
    ).toContain("尾页补充");
    settleWeMediaMutations(sharedState, ["pending"], {
      items: [{ toolCallIds: ["pending"], title: "正文", status: "rejected" }]
    });
    expect(
      resultText(await call("read", { ...body, offset: 50000 }))
    ).not.toContain("补充");
    expect(
      execute.mock.calls.filter(([c]) => c.payload.query.mode === "index")
        .length
    ).toBeGreaterThanOrEqual(2);
  });

  it("combines local edits in order and changes metadata without changing the text or stable id", async () => {
    const { call } = setup();
    await call("edit", {
      ...body,
      replacements: [{ original_text: "初稿", new_text: "新稿" }]
    });
    await call("edit", { ...body, append: "结尾" });
    const inserted = target(
      await call("edit", {
        ...body,
        insert: { anchor: "结尾", position: "before", text: "补充。" }
      })
    );
    expect(inserted).toMatchObject({
      beforeText: "新稿。结尾",
      text: "新稿。补充。结尾",
      baseRevision: createShortWorkspaceContentRevision("新稿。结尾")
    });
    const meta = { title: "发布稿", description: "交付成稿", move: "up" };
    expect(target(await call("edit", { ...body, meta }))).toMatchObject({
      meta,
      beforeText: "新稿。补充。结尾",
      text: "新稿。补充。结尾"
    });
    const index = JSON.parse(resultText(await call("read", directory)));
    expect(index.stages[1]).toMatchObject({
      id: "body",
      title: meta.title,
      description: meta.description,
      role: "body"
    });
    await expect(
      call("edit", { ...body, meta: { title: "选题" } })
    ).rejects.toThrow("重复");
    await expect(
      call("edit", { ...body, append: "x", content: "y" })
    ).rejects.toThrow("一项");
    await expect(
      call("edit", {
        ...body,
        insert: { anchor: "。", position: "after", text: "x" }
      })
    ).rejects.toThrow("多次");
  });

  it("checks new local image paths on create and edit while preserving old lines, existing assets and suggestions", async () => {
    const { call } = setup(article("![旧图](images/old.png)"));
    await expect(
      call("create", { ...create, content: "![虚构](images/nested/fake.webp)" })
    ).rejects.toThrow("images/nested/fake.webp");
    const fake = "![虚构](images/fake.png)";
    await expect(call("create", { ...create, content: fake })).rejects.toThrow(
      "images/fake.png"
    );
    await expect(
      call("edit", { ...body, append: "\n" + fake })
    ).rejects.toThrow("images/fake.png");
    const append =
      "\n![实图](images/chart.png)\n> [配图建议：画面说明｜比例｜图注]";
    expect(target(await call("edit", { ...body, append }))).toMatchObject({
      text: "![旧图](images/old.png)" + append
    });
    expect(
      target(await call("create", { ...create, content: append }))
    ).toMatchObject({ content: append });
  });

  it("uses the user-edited version on settlement, including the next proposal's revision", async () => {
    const { call, sharedState } = setup();
    await call("edit", { ...body, append: "待审" }, "review");
    settleWeMediaMutations(sharedState, ["review"], {
      items: [
        {
          title: "正文",
          status: "saved",
          toolCallIds: ["review"],
          edited: true,
          editedText: "用户改稿"
        }
      ]
    });
    expect(
      target(await call("edit", { ...body, append: "补充" }))
    ).toMatchObject({
      beforeText: "用户改稿",
      text: "用户改稿补充",
      baseRevision: createShortWorkspaceContentRevision("用户改稿")
    });
  });

  it("creates and edits a custom stage in one turn, then deletes it and restores only the rejected deletion", async () => {
    const { call, sharedState } = setup();
    const created = target(await call("create", create));
    if (created.kind !== "wemedia-stage-creation") {
      throw new Error("Expected wemedia-stage-creation");
    }
    expect(created).toMatchObject({
      kind: "wemedia-stage-creation",
      title: "采访",
      description: "采访原文",
      content: "口述材料"
    });
    expect(created.stageId).toMatch(/^stage_[a-zA-Z0-9_-]+$/u);
    const custom = { kind: "stage", id: created.stageId };
    expect(resultText(await call("read", custom))).toContain("口述材料");
    expect(
      target(await call("edit", { ...custom, append: "补录" }))
    ).toMatchObject({ text: "口述材料补录" });
    expect(target(await call("delete", custom, "del"))).toMatchObject({
      kind: "wemedia-stage-deletion",
      stageId: custom.id,
      deletedText: "口述材料补录",
      baseRevision: createShortWorkspaceContentRevision("口述材料补录")
    });
    await expect(call("read", custom)).rejects.toThrow("不存在");
    expect(resultText(await call("read", directory))).not.toContain(custom.id);
    settleWeMediaMutations(sharedState, ["del"]);
    expect(resultText(await call("read", custom))).toContain("口述材料补录");
  });

  it("rejects normalized duplicates and the 17th stage before proposing", async () => {
    const { call } = setup(article("", 12));
    await call("create", { ...create, title: "  AＢＣ " });
    await expect(call("create", create)).rejects.toThrow("16");
    const other = setup();
    await other.call("create", { ...create, title: "  AＢＣ " });
    await expect(
      other.call("create", { ...create, title: "abc" })
    ).rejects.toThrow("重复");
  });

  it.each(["topic", "outline", "body"])(
    "never proposes deletion of builtin %s",
    async (id) => {
      const { call, sharedState } = setup();
      await expect(call("delete", { kind: "stage", id })).rejects.toThrow(
        "不可删除"
      );
      expect(sharedState.pending).toHaveLength(0);
    }
  );

  it("maps successful calls to a schema-valid approval event and waits for the correct call", async () => {
    const input = articleRun();
    const { call } = setup();
    const result = await call("edit", {
      ...body,
      append: "续写",
      summary: "补写结尾"
    });
    const end = {
      type: "tool_execution_end" as const,
      toolName: "edit",
      toolCallId: "id",
      result,
      isError: false
    };
    const events = toRuntimeEvents(end, input, DEEPWRITE_FAUX_RUNTIME, "msg");
    const event = events.find((e) => e.type === "wemedia.workspace_mutation")!;
    expect(isWriteProposalEvent(event)).toBe(true);
    expect(
      WeMediaWorkspaceMutationPayloadSchema.parse({
        sessionId: event.sessionId,
        runId: event.runId,
        ...event.payload
      })
    ).toMatchObject({
      toolCallId: "id",
      workspaceId: "book_article",
      baseProjectRevision: 7,
      summary: "补写结尾",
      runtime: DEEPWRITE_FAUX_RUNTIME
    });
    expect(
      toRuntimeEvents(
        { ...end, isError: true },
        input,
        DEEPWRITE_FAUX_RUNTIME,
        "msg"
      ).some(isWriteProposalEvent)
    ).toBe(false);
    const requestUserInput = vi.fn(async () => ({
      runId: "run",
      sessionId: "session",
      requestId: "req",
      answers: []
    }));
    const gate = createWriteApprovalGate({
      runtime: DEEPWRITE_FAUX_RUNTIME,
      requestUserInput
    });
    gate.observeToolResult(end, "id");
    await gate.wait();
    expect(requestUserInput).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "write_approval",
        writeApproval: { toolCallIds: ["id"] }
      }),
      undefined
    );
  });

  it("only mounts attached catalogs and uses the shared lookup tools", async () => {
    expect(setup().tools.map((t) => t.name)).toEqual([
      "read",
      "edit",
      "create",
      "delete",
      "ask_user_question"
    ]);
    const { call } = setup(article(), {
      attachedSkills: [
        {
          source: "attached-skill",
          id: "s",
          title: "写法",
          content: "用短段落"
        }
      ],
      attachedMaterials: [
        {
          source: "attached-material",
          id: "m",
          title: "案例",
          content: "核验过的案例"
        }
      ]
    });
    expect(resultText(await call("load_skill", { name: "写法" }))).toContain(
      "用短段落"
    );
    expect(
      resultText(
        await call("query_linked_material_entries", {
          mode: "read",
          entry_id: "m"
        })
      )
    ).toContain("核验过的案例");
  });

  it("removes a rejected child proposal using the run-scoped approval id", async () => {
    const input = articleRun();
    input.subagentDefinitions = [...DEFAULT_WEMEDIA_SUBAGENTS];
    const listeners = new Set<(ids: string[]) => void>();
    const approvals: string[] = [];
    const runtime = handoffRuntime(
      input,
      (_, i) =>
        i === 0
          ? fauxAssistantMessage(fauxToolCall("create", create))
          : fauxAssistantMessage("已结束"),
      {
        onWriteApprovalSettled: (listener) => listeners.add(listener),
        requestUserInput: async (request) => {
          const ids = request.writeApproval!.toolCallIds;
          approvals.push(...ids);
          for (const listener of listeners) listener(ids);
          return {
            sessionId: "session",
            runId: "run",
            requestId: "approval",
            answers: []
          };
        }
      }
    );
    const call = calls(runtime.tools);
    await call("spawn_subagent", {
      tasks: [{ subagent_id: "topic_researcher", task: "创建采访阶段" }]
    });
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatch(/^subrun_.+:/u);
    expect(resultText(await call("read", directory))).not.toContain(
      create.title
    );
  });

  it("shares proposed stages across real spawn calls while isolating reviewer permissions and member web modes", async () => {
    const input = articleRun();
    input.writeApprovalMode = "auto-approve";
    input.subagentDefinitions = [...DEFAULT_WEMEDIA_SUBAGENTS];
    input.webSearch = runtimeConfig();
    input.webSearchEnabled = true;
    const runtime = handoffRuntime(input, (context, index) => {
      if (index === 0)
        return fauxAssistantMessage(fauxToolCall("create", create));
      if (index === 2) {
        const id =
          /采访 \(id=(stage_[\w-]+)/u.exec(context.systemPrompt ?? "")?.[1] ??
          "";
        return fauxAssistantMessage(
          fauxToolCall("read", { kind: "stage", id })
        );
      }
      return fauxAssistantMessage("任务已处理");
    });
    const spawn = toolByName(runtime.tools, "spawn_subagent");
    for (const member of DEFAULT_WEMEDIA_SUBAGENTS)
      expect(spawn.description).toContain(member.id);
    await spawn.execute("delegate", {
      tasks: [
        { subagent_id: "topic_researcher", task: "创建采访阶段" },
        { subagent_id: "fact_tone_reviewer", task: "查证采访" },
        { subagent_id: "article_drafter", task: "准备写稿" }
      ]
    });
    const names = (i: number) =>
      runtime.contexts[i]!.tools?.map((tool) => tool.name);
    expect(names(0)).toEqual(
      expect.arrayContaining([
        "read",
        "edit",
        "create",
        "delete",
        "web_search",
        "web_fetch"
      ])
    );
    expect(names(2)).toEqual(["read"]);
    expect(runtime.contexts[2]!.systemPrompt).toContain("纯净·只读模式");
    expect(runtime.contexts[2]!.systemPrompt).toContain(article().agentsMd);
    expect(lastToolText(runtime.contexts[3]!)).toContain(create.content);
    expect(names(4)).toEqual(["read", "edit", "create", "delete"]);
    expect(resultText(await calls(runtime.tools)("read", directory))).toContain(
      "采访"
    );
  });

  it("reuses read and edit for AGENTS.md with optional id, limits, Core sync, and subagent guard", async () => {
    const workspace = article();
    const initial = workspace.agentsMd!;
    const { tools, call } = setup(workspace);
    expect(tools.map((t) => t.name)).toEqual([
      "read",
      "edit",
      "create",
      "delete",
      "ask_user_question"
    ]);

    const dir = resultText(await call("read", directory));
    expect(dir).toContain("agents_md");

    await expect(
      call("edit", {
        kind: "agents_md",
        content: "未读先写",
        overwrite_mode: "replace_all"
      })
    ).rejects.toThrow("完整 read");

    const fullRead = resultText(await call("read", { kind: "agents_md" }));
    expect(fullRead).toContain(initial);
    expect(
      resultText(await call("read", { kind: "agents_md", id: "AGENTS.md" }))
    ).toContain(initial);

    await expect(
      call("edit", {
        kind: "agents_md",
        meta: { title: "禁止" }
      })
    ).rejects.toThrow("meta");

    await expect(
      call("edit", {
        kind: "agents_md",
        content: "偏".repeat(WRITING_CONTEXT_MAX_CHARACTERS + 1),
        overwrite_mode: "replace_all"
      })
    ).rejects.toThrow(String(WRITING_CONTEXT_MAX_CHARACTERS));

    const editResult = await call("edit", {
      kind: "agents_md",
      append: "\n每段控制在 120 字以内。",
      summary: "记录自媒体段落长度偏好"
    });
    expect(target(editResult)).toMatchObject({
      kind: "wemedia-writing-context-mutation",
      beforeText: initial,
      text: `${initial}\n每段控制在 120 字以内。`,
      baseRevision: createShortWorkspaceContentRevision(initial)
    });
    expect(resultText(await call("read", { kind: "agents_md" }))).toContain(
      "每段控制在 120 字以内"
    );

    const events = toRuntimeEvents(
      {
        type: "tool_execution_end",
        toolName: "edit",
        toolCallId: "wm-ctx",
        result: editResult,
        isError: false
      },
      articleRun(workspace),
      DEEPWRITE_FAUX_RUNTIME,
      "msg_wm"
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "wemedia.workspace_mutation",
        payload: expect.objectContaining({
          target: expect.objectContaining({
            kind: "wemedia-writing-context-mutation",
            text: `${initial}\n每段控制在 120 字以内。`
          })
        })
      })
    );

    const coreContext = "# 自媒体最新上下文\n\n结尾避免鸡汤升华。";
    const coreInput = articleRun({
      ...workspace,
      agentsMd: "",
      agentsMdRevision: createShortWorkspaceContentRevision(coreContext)
    });
    coreInput.writingCommandExecutor = vi.fn(
      async (command: WritingReadCommand) => {
        const { query } = command.payload;
        if (query.mode === "index") {
          return {
            status: "accepted" as const,
            requestId: command.id,
            payload: {
              ...workspace,
              mode: "index" as const,
              bookType: "wemedia" as const,
              agentsMd: coreContext,
              agentsMdRevision: createShortWorkspaceContentRevision(coreContext)
            }
          };
        }
        if (query.mode === "file" && query.documentId === "agents_md") {
          return {
            status: "accepted" as const,
            requestId: command.id,
            payload: {
              mode: "file" as const,
              id: "agents_md",
              content: coreContext,
              revision: createShortWorkspaceContentRevision(coreContext),
              length: coreContext.length,
              characters: coreContext.length
            }
          };
        }
        throw new Error(`Unexpected query: ${JSON.stringify(query)}`);
      }
    );
    const coreSetup = setup(workspace, {
      writingReader: createWeMediaWritingReader(coreInput, workspace.id)
    });
    expect(
      resultText(await coreSetup.call("read", { kind: "agents_md" }))
    ).toContain(coreContext);

    const childSetup = setup(workspace, { allowWritingContextEdit: false });
    expect(
      resultText(await childSetup.call("read", { kind: "agents_md" }))
    ).toContain(initial);
    await expect(
      childSetup.call("edit", {
        kind: "agents_md",
        append: "\n越权追加"
      })
    ).rejects.toThrow("子智能体无权修改");

    const spawnInput = articleRun(workspace);
    spawnInput.subagentDefinitions = [...DEFAULT_WEMEDIA_SUBAGENTS];
    let subagentRead = "";
    let subagentEditError = "";
    const spawnRuntime = handoffRuntime(spawnInput, (context, index) => {
      if (index === 0) {
        return fauxAssistantMessage(
          fauxToolCall("read", { kind: "agents_md" })
        );
      }
      if (index === 1) {
        subagentRead = JSON.stringify(context.messages.at(-1));
        return fauxAssistantMessage(
          fauxToolCall("edit", { kind: "agents_md", append: "\n子智能体改写" })
        );
      }
      subagentEditError = JSON.stringify(context.messages.at(-1));
      return fauxAssistantMessage("仅汇总建议给主智能体。");
    });
    await toolByName(spawnRuntime.tools, "spawn_subagent").execute("wm-spawn", {
      tasks: [{ subagent_id: "article_drafter", task: "读取并试着修改上下文" }]
    });
    expect(subagentRead).toContain(initial);
    expect(subagentEditError).toContain("子智能体无权修改");
  });
});
