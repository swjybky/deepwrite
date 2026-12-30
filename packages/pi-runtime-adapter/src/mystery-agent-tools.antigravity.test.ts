import { describe, expect, it, vi } from "vitest";
import {
  buildEmptyMysteryWorkspaceIndex,
  createDefaultMysteryTruthDocuments,
  getDefaultMysteryAgentProfile,
  mysteryTextRevision,
  type AgentRuntimeRef,
  type MysteryBookManifest,
  type MysteryWorkspaceRuntimeContext,
  type RankRadarReader
} from "@deepwrite/contracts";
import { createExternalAgentWritingTools } from "./external-agent-writing-tools";
import { experienceExecutor } from "./manual-revision.test-support";
import { renderExternalMysteryWorkspaceContext } from "./mystery";
import type { AgentRunInput, AgentRuntimeEvent } from "./runtime-types";

function sampleMysteryManifest(): MysteryBookManifest {
  const now = "2026-12-30T00:00:00.000Z";
  return {
    kind: "deepwrite.mystery-book",
    schemaVersion: 1,
    id: "mys_ag_test",
    title: "雾钟山庄",
    genre: "硬核推理",
    status: "editing",
    boardSpec: {
      playerCount: 6,
      actCountTarget: 3,
      narrativePerson: "second",
      summary: "暴风雪山庄时钟诡计"
    },
    linkedMaterialIds: [],
    linkedSkillIds: [],
    truthDocuments: createDefaultMysteryTruthDocuments(),
    roles: [
      { id: "role_1", name: "沈修", tag: "钟表匠", order: 1 },
      { id: "role_2", name: "顾晚", tag: "管家", order: 2 }
    ],
    acts: [
      { id: "act_1", title: "第一幕", order: 1 },
      { id: "act_2", title: "第二幕", order: 2 }
    ],
    clueRounds: [{ id: "round_1", title: "第一轮大厅搜证", order: 1 }],
    revision: 0,
    createdAt: now,
    updatedAt: now
  };
}

function makeMysteryInput(overrides: Partial<AgentRunInput> = {}) {
  const manifest = sampleMysteryManifest();
  const index = buildEmptyMysteryWorkspaceIndex(manifest);
  const bodyText = "原有的第一幕玩家正文。";
  const briefText = "你知道 22:00 钟声响过两次。";
  const pitchText = "沉默的钟表匠。";
  const r1 = index.roles.find((role) => role.id === "role_1")!;
  r1.pitchRevision = mysteryTextRevision(pitchText);
  const cell = index.actMatrix.find(
    (entry) => entry.roleId === "role_1" && entry.actId === "act_1"
  )!;
  cell.briefRevision = mysteryTextRevision(briefText);
  cell.bodyRevision = mysteryTextRevision(bodyText);
  cell.bodyChars = Array.from(bodyText).length;
  const docs = new Map<string, string>([
    ["role:role_1:pitch", pitchText],
    ["player_act:role_1:act_1:brief", briefText],
    ["player_act:role_1:act_1:body", bodyText]
  ]);
  const workspace: MysteryWorkspaceRuntimeContext = {
    bookId: manifest.id,
    title: manifest.title,
    genre: manifest.genre,
    activeAgentId: "mystery",
    focus: {
      stage: "scripts",
      target: {
        kind: "player_act",
        roleId: "role_1",
        actId: "act_1",
        document: "body"
      }
    },
    workspaceIndex: index,
    agentsMd: "玩家本严禁剧透真凶。"
  };
  const executor = vi.fn(async (cmd) => {
    if (cmd.type === "mystery.getWorkspaceIndex") {
      return {
        status: "accepted" as const,
        requestId: cmd.id,
        payload: { bookId: manifest.id, workspaceIndex: index }
      };
    }
    if (cmd.type === "mystery.readDocument") {
      const { target } = cmd.payload;
      const key =
        target.kind === "truth_doc"
          ? `truth_doc:${target.docId}`
          : target.kind === "role"
            ? `role:${target.roleId}:${target.document}`
            : target.kind === "player_act"
              ? `player_act:${target.roleId}:${target.actId}:${target.document}`
              : target.kind;
      const content = docs.get(key) ?? "";
      return {
        status: "accepted" as const,
        requestId: cmd.id,
        payload: {
          bookId: manifest.id,
          target,
          content,
          totalCharacters: Array.from(content).length,
          offset: 0,
          hasMore: false,
          revision: mysteryTextRevision(content),
          updatedAt: manifest.updatedAt
        }
      };
    }
    if (cmd.type === "mystery.previewOperations") {
      return {
        status: "accepted" as const,
        requestId: cmd.id,
        payload: {
          workspaceIndex: index,
          structureChanges: []
        }
      };
    }
    return {
      status: "accepted" as const,
      requestId: cmd.id,
      payload: { bookId: manifest.id, matches: [] }
    };
  });

  const input: AgentRunInput = {
    runId: "run_mys_ag",
    sessionId: "session_mys_ag",
    prompt: "写第一幕玩家正文",
    mysteryAgentProfile: getDefaultMysteryAgentProfile("mystery"),
    workspaceContext: { mysteryWorkspace: workspace },
    mysteryCommandExecutor: executor,
    manualRevisionCommandExecutor: experienceExecutor,
    ...overrides
  };
  return { input, workspace, executor };
}

describe("Antigravity Mystery workspace tools", () => {
  const runtime: AgentRuntimeRef = {
    provider: "antigravity",
    model: "synthetic-model",
    mode: "provider"
  };
  const signal = new AbortController().signal;

  it("exposes mystery 6 tools + experience + DW presets when configured, and blocks rankRadar", async () => {
    const rankRadar: RankRadarReader = {
      board: vi.fn(),
      books: vi.fn()
    };
    const { input } = makeMysteryInput({
      writeApprovalMode: "auto-approve",
      rankRadar,
      presetManagement: {
        scope: { bookType: "mystery", bookId: "mys_ag_test" },
        description: "Manage DW presets"
      },
      presetManagementCommandExecutor: async ({ id }) => ({
        status: "accepted",
        requestId: id,
        payload: { presets: [] }
      })
    });
    const events: AgentRuntimeEvent[] = [];
    const tools = createExternalAgentWritingTools(
      input,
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
      "list_dw_presets",
      "propose_distilled_experience",
      "propose_dw_preset_change",
      "read",
      "read_dw_preset",
      "search"
    ]);
    expect(names).not.toContain("query_book_ranks");

    const listed = await tools.execute("list", "call_list", {}, signal);
    const listText = listed.content
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n");
    expect(listText).toContain("雾钟山庄");
    expect(listText).toContain("第二人称（你）");
    expect(listText).toContain("role_1(沈修)");

    const textOf = (res: { content: Array<{ type: string; text?: string }> }) =>
      res.content
        .filter((part) => part.type === "text")
        .map((part) => part.text ?? "")
        .join("\n");

    // Built-in truth doc cannot be deleted
    const builtinDelRes = await tools.execute(
      "delete",
      "call_del_builtin",
      { kind: "truth_doc", id: "core_truth" },
      signal
    );
    expect(textOf(builtinDelRes)).toMatch(/内置|builtin_protected|不可删除/iu);

    // Must full-read before overwrite_mode=replace_all
    const noReadRes = await tools.execute(
      "edit",
      "call_edit_no_read",
      {
        kind: "player_act",
        role_id: "role_1",
        act_id: "act_1",
        document: "body",
        content: "你推开钟楼的木门。",
        overwrite_mode: "replace_all"
      },
      signal
    );
    expect(textOf(noReadRes)).toMatch(/read|读取/iu);
    expect(
      events.some((event) => event.type === "mystery.mutation_proposal")
    ).toBe(false);

    await tools.execute(
      "read",
      "call_read_body",
      {
        kind: "player_act",
        role_id: "role_1",
        act_id: "act_1",
        document: "body"
      },
      signal
    );
    await tools.execute(
      "edit",
      "call_edit_body",
      {
        kind: "player_act",
        role_id: "role_1",
        act_id: "act_1",
        document: "body",
        content: "你推开钟楼的木门，听见齿轮停摆的回声。",
        overwrite_mode: "replace_all"
      },
      signal
    );
    expect(
      events.some((event) => event.type === "mystery.mutation_proposal")
    ).toBe(true);
  });

  it("pauses for write approval in request-approval mode and clears proposalOverlay on settle", async () => {
    const events: AgentRuntimeEvent[] = [];
    const review = vi.fn(async ({ toolCallId }: { toolCallId: string }) => ({
      sessionId: "session_mys_ag",
      runId: "run_mys_ag",
      requestId: toolCallId,
      answers: [],
      writeApproval: {
        items: [
          {
            title: "第一幕玩家正文",
            status: "rejected" as const,
            toolCallIds: [toolCallId]
          }
        ]
      }
    }));
    const { input } = makeMysteryInput({
      writeApprovalMode: "request-approval"
    });
    const tools = createExternalAgentWritingTools(
      input,
      runtime,
      review,
      (event) => events.push(event)
    );

    await tools.execute(
      "read",
      "call_read_before",
      {
        kind: "player_act",
        role_id: "role_1",
        act_id: "act_1",
        document: "body"
      },
      signal
    );
    await tools.execute(
      "edit",
      "call_edit_reject",
      {
        kind: "player_act",
        role_id: "role_1",
        act_id: "act_1",
        document: "body",
        content: "这份草稿将被拒绝。",
        overwrite_mode: "replace_all"
      },
      signal
    );
    expect(review).toHaveBeenCalledOnce();

    // After rejection settlement, overlay is cleared and read returns disk original
    const afterRead = await tools.execute(
      "read",
      "call_read_after",
      {
        kind: "player_act",
        role_id: "role_1",
        act_id: "act_1",
        document: "body"
      },
      signal
    );
    const text = afterRead.content
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n");
    expect(text).toContain("原有的第一幕玩家正文。");
    expect(text).not.toContain("这份草稿将被拒绝。");
  });

  it("renders external mystery workspace context with boardSpec and matrix", () => {
    const { workspace } = makeMysteryInput();
    const zh = renderExternalMysteryWorkspaceContext(workspace, false);
    expect(zh).toContain("雾钟山庄");
    expect(zh).toContain("board_spec");
    expect(zh).toContain("role_1(沈修)");
    expect(renderExternalMysteryWorkspaceContext(undefined, true)).toBe("");
  });
});
