import { describe, expect, it } from "vitest";
import { buildAntigravityLongTools } from "./long-agent-tools/antigravity-tools";
import {
  createLongWorkspaceNavigationSnapshot,
  documentExecutor,
  profile,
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
    const runtimes = buildAntigravityLongTools({
      runId: "run_long_tools",
      sessionId: "session_long_tools",
      prompt: "Synthetic turn",
      promptLocale: "en-US",
      longAgentProfile: profile("long"),
      longCommandExecutor,
      workspaceContext: { longWorkspace }
    });
    const signal = new AbortController().signal;
    return {
      runtimes,
      longCommandExecutor,
      call: (name: string, args: unknown) =>
        runtimes.execute(name, `call_${name}`, args, signal)
    };
  }

  it("advertises only the approved tool names and rejects unlisted calls", () => {
    const { runtimes, call } = fixture();
    expect(runtimes.tools.map(({ name }) => name).sort()).toEqual([
      "create",
      "delete",
      "edit",
      "list",
      "propose_continuity_commit",
      "read",
      "search"
    ]);
    for (const name of [
      "ask_user_question",
      "web_search",
      "query_linked_material_entries",
      "load_skill"
    ]) {
      expect(() => call(name, {})).toThrow("Invalid DeepWrite tool arguments");
    }
  });

  it("submits a chapter deletion for impact review without writing to Core", async () => {
    const { call, longCommandExecutor } = fixture();
    expect((await call("delete", { id: "chapter_two" })).details).toMatchObject(
      {
        kind: "long-mutation-proposal",
        batch: { operations: [{ type: "chapter.delete", id: "chapter_two" }] },
        review: { action: "delete", targetId: "chapter_two" }
      }
    );
    expect(
      new Set(longCommandExecutor.mock.calls.map(([command]) => command.type))
    ).toEqual(new Set(["long.getWorkspaceIndex"]));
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

  it("reads and edits AGENTS.md through the Antigravity long proposal path", async () => {
    const { call, longCommandExecutor } = fixture();
    const readRes = await call("read", { id: "agents_md" });
    expect(JSON.stringify(readRes.content)).toContain("# 长篇上下文");
    const editRes = await call("edit", {
      id: "agents_md",
      content: "# 长篇上下文\n\n保持悬念推进。",
      overwrite_mode: "replace_all",
      summary: "记录长篇悬念偏好"
    });
    expect(editRes.details).toMatchObject({
      kind: "long-mutation-proposal",
      batch: {
        operations: [
          {
            type: "update_agents_md",
            content: "# 长篇上下文\n\n保持悬念推进。"
          }
        ]
      }
    });
    expect(
      longCommandExecutor.mock.calls.map(([command]) => command.type)
    ).toContain("long.readAgentsMd");
  });

  it("unwraps JSON-stringified documents in propose_continuity_commit", async () => {
    const index = twoWrittenChaptersIndex();
    const chapter = index.chapters[0]!;
    const runtimes = buildAntigravityLongTools({
      runId: "run_long_tools_str",
      sessionId: "session_long_tools_str",
      prompt: "Synthetic turn",
      promptLocale: "zh-CN",
      longAgentProfile: profile("long"),
      longCommandExecutor: documentExecutor(index, {
        [chapter.body.id]: "Synthetic first chapter"
      }),
      workspaceContext: {
        longWorkspace: {
          ...workspace("long", "draft", chapter.chapterCardId),
          navigation: createLongWorkspaceNavigationSnapshot(index)
        }
      }
    });
    const res = await runtimes.execute(
      "propose_continuity_commit",
      "call_commit_str",
      {
        chapter_card_id: "chapter_one",
        summary: "Confirm the first chapter",
        foreshadowing_touchpoint_decisions: "[]",
        documents: JSON.stringify({
          chapter_end_state: "End state",
          handoff: "Next chapter handoff"
        })
      },
      new AbortController().signal
    );
    expect(res.details).toMatchObject({
      kind: "long-continuity-commit-proposal",
      files: expect.any(Array)
    });
  });
});
