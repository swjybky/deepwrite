import {
  WRITING_CONTEXT_MAX_CHARACTERS,
  createShortWorkspaceContentRevision
} from "@deepwrite/contracts";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { describe, expect, it, vi } from "vitest";
import { toRuntimeEvents } from "./event-mapping";
import { screenplayWorkspace, scriptAgentProfile } from "./index.test-support";
import {
  SHORT_WORKSPACE_TOOL_MANIFEST,
  buildScriptWorkspaceTools,
  buildShortWorkspaceTools,
  createScriptWorkspaceToolSharedState,
  createShortWorkspaceToolSharedState
} from "./short-agent-tools";
import { createWritingReader } from "./short-agent-tools/core-reader";
import { settleWritingMutations } from "./short-agent-tools/settlement";
import {
  details,
  resultText,
  shortProfile,
  shortWorkspace,
  toolByName
} from "./short-agent-tools.test-support";
import {
  handoffRuntime,
  writingInput
} from "./subagent-workspace-handoff.test-support";

function workspaceFor(bookType: "short" | "script", agentsMd: string) {
  if (bookType === "script") {
    return {
      ...screenplayWorkspace(),
      agentsMd
    };
  }
  return {
    ...shortWorkspace("draft", { characterList: true }),
    agentsMd
  };
}

describe("short and script AGENTS.md tool reuse and boundaries", () => {
  it.each(["short", "script"] as const)(
    "reuses existing read/edit tools for %s AGENTS.md without adding new tools",
    async (bookType) => {
      const initial = "# 创作约定\n\n禁止空洞旁白。";
      const snapshot = workspaceFor(bookType, initial);
      const sharedState =
        bookType === "script"
          ? createScriptWorkspaceToolSharedState(
              snapshot as ReturnType<typeof screenplayWorkspace>
            )
          : createShortWorkspaceToolSharedState(
              snapshot as ReturnType<typeof shortWorkspace>
            );
      const tools =
        bookType === "script"
          ? buildScriptWorkspaceTools({
              workspace: snapshot as ReturnType<typeof screenplayWorkspace>,
              profile: scriptAgentProfile(),
              sharedState
            })
          : buildShortWorkspaceTools({
              workspace: snapshot as ReturnType<typeof shortWorkspace>,
              profile: shortProfile(),
              sharedState
            });

      expect(tools.map(({ name }) => name)).toEqual([
        ...SHORT_WORKSPACE_TOOL_MANIFEST.unified,
        "query_linked_material_entries",
        "load_skill",
        "ask_user_question"
      ]);

      const read = toolByName(tools, "read");
      const edit = toolByName(tools, "edit");
      const create = toolByName(tools, "create");
      const del = toolByName(tools, "delete");

      const unreadEdit = await edit.execute("edit-before-read", {
        kind: "agents_md",
        content: "未读取就覆盖",
        id: "agents_md",
        overwrite_mode: "replace_all"
      });
      expect(resultText(unreadEdit)).toContain("完整读取");
      expect(details(unreadEdit)).toEqual({ kind: "none" });

      const readText = resultText(
        await read.execute("read-tolerant-id", {
          kind: "agents_md",
          id: "AGENTS.md"
        })
      );
      expect(readText).toContain("kind: agents_md");
      expect(readText).toContain("id: agents_md");
      expect(readText).toContain(initial);

      await expect(
        read.execute("read-bad-document", {
          kind: "agents_md",
          id: "agents_md",
          document: "state"
        })
      ).rejects.toThrow("不要传 document");

      const noReplaceAll = await edit.execute("edit-no-replace-all", {
        kind: "agents_md",
        id: "agents_md",
        content: "缺少 replace_all"
      });
      expect(resultText(noReplaceAll)).toContain("replace_all");
      expect(details(noReplaceAll)).toEqual({ kind: "none" });

      await expect(
        edit.execute("edit-with-meta", {
          kind: "agents_md",
          id: "agents_md",
          meta: { title: "禁止" }
        })
      ).rejects.toThrow("meta");

      await expect(
        edit.execute("edit-too-long", {
          kind: "agents_md",
          id: "agents_md",
          content: "字".repeat(WRITING_CONTEXT_MAX_CHARACTERS + 1),
          overwrite_mode: "replace_all"
        })
      ).rejects.toThrow(String(WRITING_CONTEXT_MAX_CHARACTERS));

      await expect(
        create.execute("create-agents", {
          kind: "agents_md",
          title: "新建"
        })
      ).rejects.toThrow();

      const delAgents = await del.execute("delete-agents", {
        kind: "agents_md",
        id: "agents_md"
      });
      expect(resultText(delAgents)).toContain("delete 只删除");
      expect(details(delAgents)).toEqual({ kind: "none" });

      const appended = await edit.execute("append-agents", {
        kind: "agents_md",
        id: "agents_md",
        append: "\n对白尽量克制。",
        summary: "新增对白约束"
      });
      const mutationDetails = details(appended);
      expect(mutationDetails).toMatchObject({
        kind: "workspace-writing-context-mutation",
        workspaceId: snapshot.id,
        text: `${initial}\n对白尽量克制。`,
        baseRevision: createShortWorkspaceContentRevision(initial),
        summary: "新增对白约束"
      });

      const runtimeInput =
        bookType === "script"
          ? {
              sessionId: "sess_s",
              runId: "run_s",
              prompt: "记录习惯",
              scriptAgentProfile: scriptAgentProfile(),
              workspaceContext: {
                scriptWorkspace: snapshot as ReturnType<
                  typeof screenplayWorkspace
                >
              }
            }
          : {
              sessionId: "sess_s",
              runId: "run_s",
              prompt: "记录习惯",
              agentProfile: shortProfile(),
              workspaceContext: {
                shortWorkspace: snapshot as ReturnType<typeof shortWorkspace>
              }
            };
      const events = toRuntimeEvents(
        {
          type: "tool_execution_end",
          toolCallId: "append-agents",
          toolName: "edit",
          result: appended,
          isError: false
        },
        runtimeInput,
        { provider: "test", model: "test", mode: "local-faux" },
        "msg_1"
      );
      expect(events).toContainEqual(
        expect.objectContaining({
          type: "workspace.editor_mutation",
          payload: expect.objectContaining({
            mutationTarget: { kind: "writing-context" },
            text: `${initial}\n对白尽量克制。`
          })
        })
      );

      settleWritingMutations(sharedState, ["append-agents"], {
        items: [
          {
            title: "作品上下文（AGENTS.md）",
            status: "saved",
            toolCallIds: ["append-agents"],
            edited: true,
            editedText: `${initial}\n对白只写动作与潜台词。`
          }
        ]
      });
      expect(
        resultText(
          await read.execute("read-after-settle", {
            kind: "agents_md",
            id: "agents_md"
          })
        )
      ).toContain("对白只写动作与潜台词");
    }
  );

  it.each(["short", "script"] as const)(
    "refreshes %s AGENTS.md from Core reader before full-read edits",
    async (bookType) => {
      const diskContent = "# 最新核心约定\n\n结尾必须留白。";
      const snapshot = {
        ...workspaceFor(bookType, "# 旧快照"),
        readSource: "core" as const
      };
      const readerInput = {
        sessionId: "sess_core",
        runId: "run_core",
        prompt: "读取核心上下文",
        writingCommandExecutor: vi.fn(async (command) => {
          const accepted = {
            status: "accepted" as const,
            requestId: command.id
          };
          const { query } = command.payload;
          if (query.mode === "index") {
            return {
              ...accepted,
              payload: {
                mode: "index" as const,
                title: snapshot.title,
                agentsMd: {
                  content: diskContent,
                  revision: createShortWorkspaceContentRevision(diskContent),
                  truncated: false
                },
                overview: { id: "character_design", title: "人物" },
                characterStructure: { format: "text" as const },
                plotStages: snapshot.plotStages,
                sections: [],
                createdSections: [],
                counts: []
              }
            };
          }
          if (query.mode === "file" && query.documentId === "agents_md") {
            return {
              ...accepted,
              payload: {
                mode: "file" as const,
                id: "agents_md",
                content: diskContent,
                revision: createShortWorkspaceContentRevision(diskContent),
                length: diskContent.length,
                characters: diskContent.length
              }
            };
          }
          throw new Error(`Unexpected query: ${JSON.stringify(query)}`);
        })
      };
      const writingReader = createWritingReader(
        readerInput,
        snapshot.id,
        bookType
      );
      const tools =
        bookType === "script"
          ? buildScriptWorkspaceTools({
              workspace: snapshot as ReturnType<typeof screenplayWorkspace>,
              profile: scriptAgentProfile(),
              writingReader
            })
          : buildShortWorkspaceTools({
              workspace: snapshot as ReturnType<typeof shortWorkspace>,
              profile: shortProfile(),
              writingReader
            });

      const readText = resultText(
        await toolByName(tools, "read").execute("read-core", {
          kind: "agents_md",
          id: "agents_md"
        })
      );
      expect(readText).toContain(diskContent);

      const edited = await toolByName(tools, "edit").execute("edit-core", {
        kind: "agents_md",
        id: "agents_md",
        replacements: [
          { original_text: "结尾必须留白。", new_text: "结尾必须停在动作。" }
        ]
      });
      expect(details(edited)).toMatchObject({
        kind: "workspace-writing-context-mutation",
        text: "# 最新核心约定\n\n结尾必须停在动作。",
        baseRevision: createShortWorkspaceContentRevision(diskContent)
      });
    }
  );

  it.each(["short", "script"] as const)(
    "keeps %s subagents read-only on AGENTS.md while main agent allows writes",
    async (bookType) => {
      const initial = "# 长期约定\n\n不要使用网络流行语。";
      const input = writingInput(bookType);
      if (bookType === "script") {
        input.workspaceContext!.scriptWorkspace!.agentsMd = initial;
      } else {
        input.workspaceContext!.shortWorkspace!.agentsMd = initial;
      }

      let childEditError = "";
      let childReadText = "";
      const runtime = handoffRuntime(input, (context, index) => {
        if (index === 0) {
          return fauxAssistantMessage(
            fauxToolCall("read", { kind: "agents_md", id: "agents_md" })
          );
        }
        if (index === 1) {
          const last = context.messages.at(-1);
          childReadText = JSON.stringify(last);
          return fauxAssistantMessage(
            fauxToolCall("edit", {
              kind: "agents_md",
              id: "agents_md",
              append: "\n子智能体越权修改。"
            })
          );
        }
        const last = context.messages.at(-1);
        childEditError = JSON.stringify(last);
        return fauxAssistantMessage("已发现新约定并交回主智能体处理。");
      });

      await toolByName(runtime.tools, "spawn_subagent").execute(
        "subagent-agents-md",
        {
          tasks: [
            { subagent_id: "creator", task: "尝试读取并修改作品上下文。" }
          ]
        }
      );
      expect(childReadText).toContain("不要使用网络流行语");
      expect(childEditError).toContain("子智能体无权修改");
      expect(childEditError).toContain("主智能体");

      const enTools = buildShortWorkspaceTools({
        workspace: shortWorkspace("draft"),
        profile: shortProfile(),
        promptLocale: "en-US",
        allowWritingContextEdit: false
      });
      await toolByName(enTools, "read").execute("en-read", {
        kind: "agents_md",
        id: "agents_md"
      });
      await expect(
        toolByName(enTools, "edit").execute("en-edit", {
          kind: "agents_md",
          id: "agents_md",
          append: "\nBlocked"
        })
      ).rejects.toThrow("Subagents cannot edit work context (AGENTS.md)");
    }
  );
});
