import { describe, expect, it, vi } from "vitest";
import {
  ACADEMIC_TERMINOLOGY_DOCUMENT_ID,
  ACADEMIC_THESIS_OVERVIEW_DOCUMENT_ID,
  DEFAULT_ACADEMIC_AGENT_PROFILES,
  buildEmptyMysteryWorkspaceIndex,
  createDefaultMysteryTruthDocuments,
  createShortWorkspaceContentRevision,
  getDefaultMysteryAgentProfile
} from "@deepwrite/contracts";
import type {
  AntigravityUtilityRequest,
  ExternalAgentMappingPayload
} from "../antigravity";
import {
  fetchOfficialAgentMappingBundle,
  prepareOfficialAgentMappingBundle
} from "./official-agent-commands";

describe("fetchOfficialAgentMappingBundle", () => {
  it("preserves member tools configuration and parses subagent roster from core", async () => {
    const mappingPayload: ExternalAgentMappingPayload = {
      workId: "short_demo_01",
      workType: "short",
      instructions: "# Main agent system prompt",
      rules: "# Rules",
      members: [
        {
          id: "story_designer",
          name: "故事设计大师",
          description: "负责融梗和结构",
          prompt: "读取素材索引后生成融梗方案",
          mcp: false,
          tools: "read"
        },
        {
          id: "polish_editor",
          name: "润色编辑",
          description: "直接修订正文",
          prompt: "润色文本",
          mcp: true,
          tools: "full"
        },
        {
          id: "pure_critic",
          name: "纯审稿人",
          description: "仅给建议不调用工具",
          prompt: "给出评审意见",
          mcp: false,
          tools: "none"
        }
      ]
    };

    const request = vi.fn<AntigravityUtilityRequest>(
      async (_service, command) => ({
        requestId: command.id,
        status: "accepted" as const,
        payload: {
          workId: "short_demo_01",
          treeHash: "a".repeat(64),
          sources: [
            {
              path: "AGENTS.md",
              kind: "fixed" as const,
              sha256: "b".repeat(64),
              size: 10,
              content: "# AGENTS\n"
            },
            {
              path: ".agents/rules/materials.md",
              kind: "fixed" as const,
              sha256: "c".repeat(64),
              size: 20,
              content: "# Materials Rule\n"
            },
            {
              path: "materials/INDEX.md",
              kind: "fixed" as const,
              sha256: "d".repeat(64),
              size: 25,
              content: "# Materials Index\n"
            }
          ],
          subagents: [
            {
              id: "story_designer",
              name: "故事设计大师",
              nativeName: "story-designer-1a2b"
            }
          ]
        }
      })
    );

    const bundle = await fetchOfficialAgentMappingBundle(
      request,
      mappingPayload
    );

    expect(request).toHaveBeenCalledTimes(1);
    const [, sentCommand] = request.mock.calls[0]!;
    expect(sentCommand.type).toBe("core.official_agent_mapping_sources");
    const sentMembers = (
      sentCommand.payload as {
        members: Array<{ id: string; tools?: string }>;
      }
    ).members;
    expect(sentMembers).toEqual([
      expect.objectContaining({ id: "story_designer", tools: "read" }),
      expect.objectContaining({ id: "polish_editor", tools: "full" }),
      expect.objectContaining({ id: "pure_critic", tools: "none" })
    ]);
    expect(bundle.subagents).toEqual([
      {
        id: "story_designer",
        name: "故事设计大师",
        nativeName: "story-designer-1a2b"
      }
    ]);
  });

  it("prepares official-agent mapping bundles for academic (with citation style) and mystery (with narrative person)", async () => {
    const emptyRev = createShortWorkspaceContentRevision("");
    const requestCommand = vi.fn<AntigravityUtilityRequest>(
      async (_service, command) => ({
        requestId: command.id,
        status: "accepted" as const,
        payload: {
          workId: (command.payload as { workId: string }).workId,
          treeHash: "a".repeat(64),
          sources: []
        }
      })
    );
    const ctx = {
      supervisor: { requestCommand },
      requireAgentTeamConfigStore: () => ({}) as never
    };

    const academicResult = await prepareOfficialAgentMappingBundle(
      ctx,
      {
        sessionId: "s_acad",
        message: "润色引言",
        workspaceContext: {
          academicWorkspace: {
            id: "book_acad_oa",
            title: "学术论文",
            subtype: "empirical_paper",
            citationStyle: "ieee",
            readSource: "inline",
            projectRevision: 1,
            foundation: {
              thesisOverview: {
                id: ACADEMIC_THESIS_OVERVIEW_DOCUMENT_ID,
                title: "总述",
                revision: emptyRev,
                characters: 0
              },
              terminology: {
                id: ACADEMIC_TERMINOLOGY_DOCUMENT_ID,
                title: "术语",
                revision: emptyRev,
                characters: 0
              },
              cards: []
            },
            frameworkStages: [],
            manuscript: { chapters: [], sections: [] }
          }
        }
      },
      "zh-CN",
      undefined,
      undefined,
      undefined,
      undefined,
      DEFAULT_ACADEMIC_AGENT_PROFILES[0]
    );
    expect(academicResult.target).toBe("academic");
    expect(academicResult.bundle.workId).toBe("book_acad_oa");
    const acadPayload = requestCommand.mock.calls[0]![1].payload as {
      workType: string;
      instructions: string;
    };
    expect(acadPayload.workType).toBe("academic");
    expect(acadPayload.instructions).toContain("IEEE");

    const now = "2026-12-30T00:00:00.000Z";
    const mysteryManifest = {
      kind: "deepwrite.mystery-book" as const,
      schemaVersion: 1 as const,
      id: "mys_oa_01",
      title: "雾钟山庄",
      genre: "硬核推理" as const,
      status: "editing" as const,
      boardSpec: {
        playerCount: 6,
        actCountTarget: 3,
        narrativePerson: "first" as const,
        summary: ""
      },
      linkedMaterialIds: [],
      linkedSkillIds: [],
      truthDocuments: createDefaultMysteryTruthDocuments(),
      roles: [{ id: "role_1", name: "沈修", tag: "", order: 1 }],
      acts: [{ id: "act_1", title: "第一幕", order: 1 }],
      clueRounds: [],
      revision: 0,
      createdAt: now,
      updatedAt: now
    };
    const mysteryResult = await prepareOfficialAgentMappingBundle(
      ctx,
      {
        sessionId: "s_mys",
        message: "写第一幕",
        workspaceContext: {
          mysteryWorkspace: {
            bookId: mysteryManifest.id,
            title: mysteryManifest.title,
            genre: mysteryManifest.genre,
            activeAgentId: "mystery",
            focus: { stage: "scripts" },
            workspaceIndex: buildEmptyMysteryWorkspaceIndex(mysteryManifest)
          }
        }
      },
      "zh-CN",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      getDefaultMysteryAgentProfile("mystery")
    );
    expect(mysteryResult.target).toBe("mystery");
    expect(mysteryResult.bundle.workId).toBe("mys_oa_01");
    const mysPayload = requestCommand.mock.calls[1]![1].payload as {
      workType: string;
      instructions: string;
    };
    expect(mysPayload.workType).toBe("mystery");
    expect(mysPayload.instructions).toContain("第一人称「我」");
  });
});
