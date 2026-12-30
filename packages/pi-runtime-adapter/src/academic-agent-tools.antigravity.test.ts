import { describe, expect, it, vi } from "vitest";
import {
  ACADEMIC_TERMINOLOGY_DOCUMENT_ID,
  ACADEMIC_THESIS_OVERVIEW_DOCUMENT_ID,
  DEFAULT_ACADEMIC_AGENT_PROFILES,
  createAcademicCardDocumentId,
  createAcademicSectionDocumentId,
  createShortWorkspaceContentRevision,
  type AcademicWorkspaceRuntimeContext,
  type AgentRuntimeRef,
  type RankRadarReader
} from "@deepwrite/contracts";
import { createExternalAgentWritingTools } from "./external-agent-writing-tools";
import { experienceExecutor } from "./manual-revision.test-support";
import { renderExternalAcademicWorkspaceContext } from "./prompts-academic";
import type { AgentRunInput, AgentRuntimeEvent } from "./runtime-types";

function mkDoc(id: string, title: string, content: string) {
  return {
    id,
    title,
    revision: createShortWorkspaceContentRevision(content),
    characters: content.length,
    content
  };
}

function academicWorkspaceFixture(): AcademicWorkspaceRuntimeContext {
  return {
    id: "book-acad-ag",
    title: "反重力学术验证论文",
    subtype: "empirical_paper",
    citationStyle: "gbt7714",
    agentsMd: "全文采用中文学术书面语。",
    readSource: "inline",
    projectRevision: 5,
    foundation: {
      thesisOverview: mkDoc(
        ACADEMIC_THESIS_OVERVIEW_DOCUMENT_ID,
        "研究总述与核心贡献",
        "核心论点：结构化证据卡可降低引用幻觉。"
      ),
      terminology: mkDoc(
        ACADEMIC_TERMINOLOGY_DOCUMENT_ID,
        "术语与符号表",
        "- EG：证据门控机制"
      ),
      cards: [
        {
          id: "card-vaswani",
          citeKey: "Vaswani2017",
          cardType: "literature",
          title: "Attention Is All You Need",
          documentId: createAcademicCardDocumentId("card-vaswani"),
          revision: createShortWorkspaceContentRevision(
            "Vaswani et al. (2017) 提出 Transformer 架构。"
          ),
          characters: 36,
          content: "Vaswani et al. (2017) 提出 Transformer 架构。"
        }
      ]
    },
    frameworkStages: [
      {
        id: "problem_and_gap",
        title: "研究问题与缺口",
        description: "梳理研究问题与缺口",
        enabled: true,
        builtin: true,
        document: mkDoc(
          "stage-problem",
          "研究问题与缺口",
          "当前缺乏可核验引用链。"
        )
      },
      {
        id: "method_framework",
        title: "研究方法框架",
        description: "方法论设计",
        enabled: true,
        builtin: true,
        document: mkDoc("stage-method", "研究方法框架", "采用双阶段门控。")
      }
    ],
    manuscript: {
      chapters: [{ id: "chap-1", title: "第一章 引言", order: 1 }],
      sections: [
        {
          id: "sec-1",
          chapterId: "chap-1",
          title: "1.1 研究背景",
          wordCountRequirement: "800 字",
          order: 1,
          brief: mkDoc(
            createAcademicSectionDocumentId("sec-1", "brief"),
            "1.1 研究背景 · 写作要旨",
            "引入背景并引用 Vaswani2017。"
          ),
          body: mkDoc(
            createAcademicSectionDocumentId("sec-1", "body"),
            "1.1 研究背景 · 正文",
            "Transformer 架构推动了大语言模型发展 [1]。"
          ),
          state: mkDoc(
            createAcademicSectionDocumentId("sec-1", "state"),
            "1.1 研究背景 · 节末状态",
            "已引出研究动机。"
          )
        }
      ]
    }
  };
}

function makeAcademicInput(
  workspace: AcademicWorkspaceRuntimeContext,
  overrides: Partial<AgentRunInput> = {}
): AgentRunInput {
  return {
    runId: "run_acad_ag",
    sessionId: "session_acad_ag",
    prompt: "润色引言",
    academicAgentProfile: DEFAULT_ACADEMIC_AGENT_PROFILES[0]!,
    workspaceContext: { academicWorkspace: workspace },
    writingCommandExecutor: async ({ id }) => ({
      status: "accepted",
      requestId: id,
      payload: {}
    }),
    manualRevisionCommandExecutor: experienceExecutor,
    ...overrides
  };
}

describe("Antigravity Academic workspace tools", () => {
  const runtime: AgentRuntimeRef = {
    provider: "antigravity",
    model: "synthetic-model",
    mode: "provider"
  };
  const signal = new AbortController().signal;

  it("exposes academic 6 tools + experience and blocks rankRadar and DW preset tools", async () => {
    const workspace = academicWorkspaceFixture();
    const events: AgentRuntimeEvent[] = [];
    const rankRadar: RankRadarReader = {
      board: vi.fn(),
      books: vi.fn()
    };
    const tools = createExternalAgentWritingTools(
      makeAcademicInput(workspace, {
        writeApprovalMode: "auto-approve",
        rankRadar,
        presetManagement: {
          scope: { bookType: "academic", bookId: workspace.id },
          description: "should be blocked for academic"
        }
      }),
      runtime,
      vi.fn(),
      (event) => events.push(event)
    );
    const names = tools.tools.map((tool) => tool.name).sort();
    expect(names).toEqual([
      "create",
      "delete",
      "edit",
      "list",
      "propose_distilled_experience",
      "read",
      "search"
    ]);
    expect(names).not.toContain("query_book_ranks");
    expect(names).not.toContain("list_dw_presets");

    const listed = await tools.execute("list", "call_list", {}, signal);
    const listText = listed.content
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n");
    expect(listText).toContain("Vaswani2017");
    expect(listText).toContain("sec-1");

    // Addressing reference_card by citeKey (case-insensitive)
    const cardRead = await tools.execute(
      "read",
      "call_read_card",
      { kind: "reference_card", id: "vaswani2017" },
      signal
    );
    expect(
      cardRead.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n")
    ).toContain("Transformer");

    const textOf = (res: { content: Array<{ type: string; text?: string }> }) =>
      res.content
        .filter((part) => part.type === "text")
        .map((part) => part.text ?? "")
        .join("\n");

    // Duplicate citeKey (case-insensitive) is rejected
    await expect(
      tools.execute(
        "create",
        "call_dup_card",
        {
          kind: "reference_card",
          cite_key: "vaswani2017",
          title: "Duplicate",
          content: "dup"
        },
        signal
      )
    ).rejects.toThrow(/cite_key|已存在|重复/iu);

    // Built-in framework stage cannot be deleted
    await expect(
      tools.execute(
        "delete",
        "call_del_builtin",
        { kind: "framework_stage", id: "problem_and_gap" },
        signal
      )
    ).rejects.toThrow(/内置|不可删除/iu);

    // Full-read credential check before overwrite_mode=replace_all
    const noReadRes = await tools.execute(
      "edit",
      "call_edit_no_read",
      {
        kind: "section",
        id: "sec-1",
        document: "body",
        content: "覆盖文本",
        overwrite_mode: "replace_all"
      },
      signal
    );
    expect(textOf(noReadRes)).toMatch(/read|读取/iu);
    expect(
      events.some((event) => event.type === "academic.workspace_mutation")
    ).toBe(false);

    await tools.execute(
      "read",
      "call_read_full",
      { kind: "section", id: "sec-1", document: "body" },
      signal
    );
    await tools.execute(
      "edit",
      "call_edit_ok",
      {
        kind: "section",
        id: "sec-1",
        document: "body",
        content: "更新后的引言正文 [1]。",
        overwrite_mode: "replace_all"
      },
      signal
    );
    expect(
      events.some((event) => event.type === "academic.workspace_mutation")
    ).toBe(true);
  });

  it("pauses for write approval and cleans up rejected pending objects after settle", async () => {
    const workspace = academicWorkspaceFixture();
    const events: AgentRuntimeEvent[] = [];
    const review = vi.fn(async ({ toolCallId }: { toolCallId: string }) => ({
      sessionId: "session_acad_ag",
      runId: "run_acad_ag",
      requestId: toolCallId,
      answers: [],
      writeApproval: {
        items: [
          {
            title: "新建文献卡",
            status: "rejected" as const,
            toolCallIds: [toolCallId]
          }
        ]
      }
    }));
    const tools = createExternalAgentWritingTools(
      makeAcademicInput(workspace, { writeApprovalMode: "request-approval" }),
      runtime,
      review,
      (event) => events.push(event)
    );

    await tools.execute(
      "create",
      "call_create_card",
      {
        kind: "reference_card",
        cite_key: "Brown2020",
        card_type: "literature",
        title: "GPT-3",
        content: "Brown et al. (2020)"
      },
      signal
    );

    expect(review).toHaveBeenCalledOnce();
    const listedAfterReject = await tools.execute(
      "list",
      "call_list_after",
      {},
      signal
    );
    const text = listedAfterReject.content
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n");
    expect(text).not.toContain("Brown2020");
    expect(text).not.toContain("pending:academic-");
  });

  it("renders external academic workspace context with directory, citation style, and AGENTS.md", () => {
    const workspace = academicWorkspaceFixture();
    const zh = renderExternalAcademicWorkspaceContext(workspace, false);
    expect(zh).toContain("反重力学术验证论文");
    expect(zh).toContain("Vaswani2017");
    expect(zh).toContain("GB/T 7714");
    expect(zh).toContain("全文采用中文学术书面语。");
    expect(zh).toContain('edit(kind="agents_md")');

    const en = renderExternalAcademicWorkspaceContext(workspace, true);
    expect(en).toContain("Citation style hard constraint");
    expect(en).toContain('edit(kind="agents_md")');
    expect(renderExternalAcademicWorkspaceContext(undefined, false)).toBe("");
  });
});
