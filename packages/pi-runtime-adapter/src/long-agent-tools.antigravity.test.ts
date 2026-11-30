import { describe, expect, it, vi } from "vitest";
import type { MaterialCommandExecutor } from "./material-query-runtime";
import { buildAntigravityLongTools } from "./long-agent-tools/antigravity-tools";
import {
  createLongWorkspaceNavigationSnapshot,
  documentExecutor,
  profile,
  resultText,
  twoWrittenChaptersIndex,
  workspace
} from "./long-agent-tools.test-support";

describe("Antigravity long workspace tools", () => {
  function fixture() {
    const index = twoWrittenChaptersIndex();
    const chapter = index.chapters[0]!;
    const longWorkspace = {
      ...workspace("long", "draft", chapter.chapterCardId),
      navigation: createLongWorkspaceNavigationSnapshot(index)
    };
    const longCommandExecutor = documentExecutor(index, {
      [chapter.body.id]: "Synthetic first chapter",
      [chapter.characterState.id]: "The narrator arrived",
      [chapter.handoff.id]: "The next chapter starts at dawn"
    });
    const scope = {
      bookId: index.bookId,
      bookType: "long",
      stageId: "draft",
      kinds: ["plot"]
    } as const;
    const materialCommandExecutor = vi.fn<MaterialCommandExecutor>(
      async (command) => ({
        status: "accepted",
        requestId: command.id,
        payload: { status: "ok", entries: [], total: 0, notices: [] }
      })
    );
    const runtimes = buildAntigravityLongTools({
      runId: "run_long_tools",
      sessionId: "session_long_tools",
      prompt: "Synthetic turn",
      promptLocale: "en-US",
      longAgentProfile: profile("long"),
      longCommandExecutor,
      materialCommandExecutor,
      workspaceContext: {
        longWorkspace,
        materialCatalog: {
          scope: { ...scope, kinds: [...scope.kinds] },
          entries: [],
          total: 0,
          notices: []
        },
        attachedSkills: [
          {
            id: "skill-test",
            title: "Narrator guide",
            content: "Guide to the narrator's voice.",
            source: "attached-skill"
          }
        ]
      }
    });
    const signal = new AbortController().signal;
    return {
      runtimes,
      longCommandExecutor,
      materialCommandExecutor,
      scope,
      call: (name: string, args: unknown) =>
        runtimes.execute(name, `call_${name}`, args, signal)
    };
  }

  it("advertises only the approved tool names and rejects unlisted calls", () => {
    const { runtimes, call } = fixture();
    expect(runtimes.tools.map(({ name }) => name).sort()).toEqual([
      "create",
      "edit",
      "list",
      "load_skill",
      "propose_continuity_commit",
      "query_linked_material_entries",
      "read",
      "search"
    ]);
    for (const name of ["delete", "ask_user_question", "web_search"]) {
      expect(() => call(name, {})).toThrow("Invalid DeepWrite tool arguments");
    }
  });

  it("queries materials through the bound read scope and only loads attached skills", async () => {
    const { call, materialCommandExecutor, scope } = fixture();
    expect(
      resultText(await call("query_linked_material_entries", { mode: "list" }))
    ).toContain("0 readable materials found");
    expect(materialCommandExecutor.mock.calls[0]?.[0]).toMatchObject({
      type: "catalog.queryMaterials",
      payload: { scope, mode: "list" },
      context: {
        sessionId: "session_long_tools",
        runId: "run_long_tools",
        resourceId: scope.bookId
      }
    });
    expect(
      resultText(await call("load_skill", { name: "Narrator guide" }))
    ).toContain("Guide to the narrator's voice.");
    expect(() => call("load_skill", { path: "outside.md" })).toThrow(
      "Invalid DeepWrite tool arguments"
    );
  });

  it("returns structure and ledger proposals without making a Core write request", async () => {
    const { call, longCommandExecutor } = fixture();
    expect(
      (await call("create", { kind: "volume", meta: { title: "New volume" } }))
        .details
    ).toMatchObject({
      kind: "long-mutation-proposal",
      batch: {
        operations: [expect.objectContaining({ type: "volume.create" })]
      }
    });
    expect(
      (
        await call("propose_continuity_commit", {
          chapter_card_id: "chapter_one",
          summary: "Confirm the first chapter",
          foreshadowing_touchpoint_decisions: []
        })
      ).details
    ).toMatchObject({
      kind: "long-ledger-commit-proposal",
      input: { chapterCardIds: ["chapter_one"] }
    });
    expect(
      longCommandExecutor.mock.calls.map(([command]) => command.type)
    ).not.toContain("long.commitChapter");
    expect(
      new Set(longCommandExecutor.mock.calls.map(([command]) => command.type))
    ).toEqual(new Set(["long.getWorkspaceIndex", "long.readDocument"]));
  });
});
