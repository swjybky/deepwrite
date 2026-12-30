import { describe, expect, it } from "vitest";
import type { WorkspaceDocument } from "../types/workspace";
import {
  AGENT_MODEL_SELECTION_STORAGE_KEY,
  activeAgentDocumentForSelection,
  agentConversationKeyForDocument,
  agentRunScopeForDocument,
  defaultExternalAgentForScope,
  parseAgentModelSelection,
  parseAgentRunPreferences,
  resolveAgentRunPreferencesForScope
} from "./agentRunPreferences";

function workspaceDocument(
  workspaceId: string | undefined,
  stageId?: WorkspaceDocument["stageId"],
  workspaceType: "short" | "script" = "short"
): WorkspaceDocument {
  return {
    id: `${workspaceId ?? "global"}:${stageId ?? "other"}`,
    domain: "creation",
    title: "文稿",
    eyebrow: "创作空间",
    path: ["文稿"],
    content: "",
    ...(workspaceId
      ? { workspaceId, workspaceType, workspaceTitle: "书籍" }
      : {}),
    ...(stageId ? { stageId } : {})
  };
}

describe("agent run preferences", () => {
  it("offers the default agent only to works that can run it", () => {
    const agent = { provider: "codex" as const, model: "gpt" };
    const documents = [
      workspaceDocument("story"),
      { ...workspaceDocument("paper"), workspaceType: "academic" as const }
    ];
    const resolve = (scope: string) =>
      defaultExternalAgentForScope(agent, scope, documents);
    expect(resolve("book:story")).toEqual(agent);
    expect(resolve("book:paper")).toEqual(agent);
    expect(resolve("mystery:mys_01")).toEqual(agent);
    expect(resolve("long:novel")).toEqual(agent);
    for (const scope of ["mystery", "library:skill", "general"])
      expect(resolve(scope)).toBeNull();
    expect(
      defaultExternalAgentForScope(null, "long:novel", documents)
    ).toBeNull();
  });

  it("falls back from per-book mystery scope preferences to legacy mystery scope", () => {
    const legacy = {
      temperature: 0.4,
      approvalMode: "auto-approve" as const,
      agentTeamMode: "normal" as const
    };
    const bookSpecific = {
      temperature: 0.9,
      approvalMode: "request-approval" as const,
      agentTeamMode: "team" as const
    };
    expect(
      resolveAgentRunPreferencesForScope(
        { mystery: legacy, "mystery:mys_2": bookSpecific },
        "mystery:mys_1"
      )
    ).toEqual(legacy);
    expect(
      resolveAgentRunPreferencesForScope(
        { mystery: legacy, "mystery:mys_2": bookSpecific },
        "mystery:mys_2"
      )
    ).toEqual(bookSpecific);
    expect(
      resolveAgentRunPreferencesForScope({ mystery: legacy }, "book:other")
    ).toBeUndefined();
  });

  it("keeps the global model and thinking selection in a dedicated persisted value", () => {
    expect(AGENT_MODEL_SELECTION_STORAGE_KEY).toBe(
      "deepwrite:agent-model-selection:v1"
    );
    expect(
      parseAgentModelSelection(
        JSON.stringify({ selectedModelId: "writer", thinkingLevel: "high" })
      )
    ).toEqual({ selectedModelId: "writer", thinkingLevel: "high" });
    expect(
      parseAgentModelSelection(
        JSON.stringify({
          selectedModelId: "writer",
          thinkingLevel: "high",
          webSearchEnabled: true
        })
      )
    ).toEqual({
      selectedModelId: "writer",
      thinkingLevel: "high",
      webSearchEnabled: true
    });
    expect(
      parseAgentModelSelection(
        JSON.stringify({
          selectedModelId: "writer",
          thinkingLevel: "not valid"
        })
      )
    ).toBeUndefined();
    expect(parseAgentModelSelection("not-json")).toBeUndefined();
  });

  it("shares one conversation across all stages and sections of each book", () => {
    const firstOther = workspaceDocument("book-one");
    const secondOther = workspaceDocument("book-two");
    const firstPlot = workspaceDocument("book-one", "plot_design");
    const shortDraftRoot = {
      ...workspaceDocument("book-one", "draft"),
      shortAgentId: "short" as const
    };
    const scriptDraftRoot = {
      ...workspaceDocument("script-one", "draft", "script"),
      shortAgentId: "script" as const
    };

    expect(agentConversationKeyForDocument(firstOther)).toBe("book-one:chat");
    expect(agentConversationKeyForDocument(secondOther)).toBe("book-two:chat");
    expect(agentConversationKeyForDocument(firstPlot)).toBe("book-one:chat");
    expect(
      agentConversationKeyForDocument(
        workspaceDocument("script-one", "plot_design", "script")
      )
    ).toBe("script-one:chat");
    expect(
      agentConversationKeyForDocument({
        ...shortDraftRoot,
        expertSectionId: "section-1"
      })
    ).toBe(agentConversationKeyForDocument(shortDraftRoot));
    expect(
      agentConversationKeyForDocument({
        ...shortDraftRoot,
        expertSectionId: "section-2"
      })
    ).toBe("book-one:chat");
    expect(
      agentConversationKeyForDocument({
        ...scriptDraftRoot,
        expertSectionId: "episode-1"
      })
    ).toBe(agentConversationKeyForDocument(scriptDraftRoot));
    expect(
      agentConversationKeyForDocument({
        ...scriptDraftRoot,
        expertSectionId: "episode-2"
      })
    ).toBe("script-one:chat");
    expect(
      agentConversationKeyForDocument({
        ...shortDraftRoot,
        workspaceId: "book-two",
        expertSectionId: "section-1"
      })
    ).toBe("book-two:chat");
    for (const stage of [
      "character_design",
      "plot_design",
      "intro_design",
      "plot_refine",
      "outline",
      "draft"
    ]) {
      expect(
        agentConversationKeyForDocument(workspaceDocument("book-one", stage))
      ).toBe("book-one:chat");
      expect(
        agentConversationKeyForDocument(
          workspaceDocument("script-one", stage, "script")
        )
      ).toBe("script-one:chat");
    }
    expect(agentRunScopeForDocument(firstOther)).toBe("book:book-one");
    expect(agentRunScopeForDocument(secondOther)).toBe("book:book-two");
    expect(agentConversationKeyForDocument(workspaceDocument(undefined))).toBe(
      "general"
    );
  });

  it("shares one management conversation inside a library and isolates domains", () => {
    const materialEntry: WorkspaceDocument = {
      id: "material-entry-1",
      domain: "material",
      title: "素材一",
      eyebrow: "素材",
      path: ["素材库", "素材一"],
      content: "",
      libraryId: "shared-library",
      catalogEntryId: "entry-1"
    };
    const secondMaterialEntry: WorkspaceDocument = {
      ...materialEntry,
      id: "material-entry-2",
      libraryId: "other-library",
      catalogEntryId: "entry-2"
    };
    const skillEntry: WorkspaceDocument = {
      ...materialEntry,
      id: "skill-entry-1",
      domain: "skill"
    };

    expect(agentConversationKeyForDocument(materialEntry)).toBe(
      "library:material"
    );
    expect(agentConversationKeyForDocument(secondMaterialEntry)).toBe(
      "library:material"
    );
    expect(agentConversationKeyForDocument(skillEntry)).toBe("library:skill");
    expect(agentRunScopeForDocument(materialEntry)).toBe("library:material");
    const activeBookDocument = workspaceDocument("book-one", "outline");
    expect(
      activeAgentDocumentForSelection(materialEntry, activeBookDocument)
    ).toBe(materialEntry);
    expect(
      activeAgentDocumentForSelection(
        workspaceDocument("book-two", "plot_design"),
        activeBookDocument
      )
    ).toBe(activeBookDocument);
  });

  it("defaults a project to team mode but keeps a saved normal choice", () => {
    const preference = { temperature: 0.7, approvalMode: "auto-approve" };
    expect(
      parseAgentRunPreferences(
        JSON.stringify({
          "book:new": preference,
          "book:saved": { ...preference, agentTeamMode: "normal" }
        })
      )
    ).toEqual({
      "book:new": { ...preference, agentTeamMode: "team" },
      "book:saved": { ...preference, agentTeamMode: "normal" }
    });
  });

  it("accepts the longest valid book-scoped preference key", () => {
    const scope = `book:${"b".repeat(512)}`;
    const preference = {
      temperature: 0.7,
      approvalMode: "request-approval"
    } as const;

    expect(
      parseAgentRunPreferences(JSON.stringify({ [scope]: preference }))
    ).toEqual({
      [scope]: { ...preference, agentTeamMode: "team" }
    });
    expect(
      parseAgentRunPreferences(JSON.stringify({ [`${scope}x`]: preference }))
    ).toEqual({});
  });

  it("keeps project-scoped temperature, approval and team choices", () => {
    expect(
      parseAgentRunPreferences(
        JSON.stringify({
          "book:book-one": {
            selectedModelId: "writer",
            thinkingLevel: "high",
            temperature: 1.2,
            approvalMode: "auto-approve",
            agentTeamMode: "team"
          },
          "book:book-two": {
            selectedModelId: "plain-writer",
            thinkingLevel: "off",
            temperature: 0.6,
            approvalMode: "request-approval"
          }
        })
      )
    ).toEqual({
      "book:book-one": {
        temperature: 1.2,
        approvalMode: "auto-approve",
        agentTeamMode: "team"
      },
      "book:book-two": {
        temperature: 0.6,
        approvalMode: "request-approval",
        agentTeamMode: "team"
      }
    });
  });

  it("drops malformed scopes without discarding valid project preferences", () => {
    expect(
      parseAgentRunPreferences(
        JSON.stringify({
          "book:valid": {
            temperature: 0.7,
            approvalMode: "request-approval"
          },
          "book:bad-temperature": {
            temperature: "0.7",
            approvalMode: "request-approval"
          },
          "book:bad-approval": {
            temperature: 0.7,
            approvalMode: "always"
          },
          "book:bad-team-mode": {
            temperature: 0.7,
            approvalMode: "request-approval",
            agentTeamMode: "automatic"
          },
          "book:out-of-range-temperature": {
            temperature: 2.1,
            approvalMode: "request-approval"
          }
        })
      )
    ).toEqual({
      "book:valid": {
        temperature: 0.7,
        approvalMode: "request-approval",
        agentTeamMode: "team"
      }
    });
    expect(parseAgentRunPreferences("not-json")).toEqual({});
  });
});
