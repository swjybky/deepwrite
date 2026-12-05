import { describe, expect, it, vi } from "vitest";
import type {
  AntigravityUtilityRequest,
  ExternalAgentMappingPayload
} from "../antigravity";
import { fetchOfficialAgentMappingBundle } from "./official-agent-commands";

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
});
