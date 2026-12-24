import { createShortWorkspaceContentRevision } from "@deepwrite/contracts";
import { describe, expect, it } from "vitest";
import { longReferenceTargets } from "./long-agent-tools/reference-targets";
import { writingReferenceTargets } from "./short-agent-tools/reference-targets";
import { createShortWorkspaceToolSharedState } from "./short-agent-tools";
import { shortWorkspace } from "./short-agent-tools.test-support";
import {
  createWeMediaWorkspaceToolSharedState,
  weMediaReferenceTargets
} from "./wemedia-agent-tools";
import { article } from "./wemedia.test-support";
import {
  documentExecutor,
  fixtureStoryPlotIndex,
  fixtureWorldbuildingIndex,
  longTools,
  profile,
  resultText,
  twoWrittenChaptersIndex,
  workspace
} from "./long-agent-tools.test-support";
import { resolveDwPresetWorld } from "./subagent-dw-preset-world";

describe("DW preset reference targets", () => {
  it("maps short work titles to read locators", () => {
    const work = shortWorkspace("draft", { characterList: true });
    const targets = writingReferenceTargets(
      work,
      createShortWorkspaceToolSharedState(work)
    );
    expect(targets).toContainEqual({
      title: "第一节",
      locator: "draft_section/section-1/body"
    });
    expect(targets).toContainEqual({
      title: "林默",
      locator: "character/character-lin"
    });
    expect(targets).toContainEqual({
      title: "character_design",
      locator: "character_overview/character_design"
    });
    expect(
      targets.some((target) => target.locator.startsWith("plot_stage/"))
    ).toBe(true);
  });

  it("maps long book titles to ids and documents", async () => {
    const index = twoWrittenChaptersIndex();
    const targets = await longReferenceTargets({
      workspace: workspace("long", "draft"),
      profile: profile("long"),
      sessionId: "session_targets",
      runId: "run_targets",
      executor: documentExecutor(index)
    });
    const chapter = index.plot.chapterCards[0]!;
    expect(targets).toContainEqual({
      title: chapter.title,
      locator: `${chapter.id}/body`
    });
    expect(targets).toContainEqual({
      title: index.characters[0]!.name,
      locator: `${index.characters[0]!.id}/core_profile`
    });
    expect(targets).toContainEqual({
      title: "全书故事线",
      locator: "book_line"
    });
    expect(targets).toContainEqual({ title: "全书主线", locator: "book_line" });
  });

  it("includes plot entities and world categories of the index", async () => {
    const index = fixtureStoryPlotIndex();
    const targets = await longReferenceTargets({
      workspace: workspace("long", "plot_design"),
      profile: profile("long"),
      sessionId: "session_targets",
      runId: "run_targets",
      executor: documentExecutor(index)
    });
    const arc = index.plot.arcs[0]!;
    expect(targets).toContainEqual({ title: arc.title, locator: arc.id });
  });

  it("maps wemedia stages and AGENTS.md aliases to read locators", () => {
    const state = createWeMediaWorkspaceToolSharedState(article());
    expect(weMediaReferenceTargets(state)).toEqual([
      { title: "选题", locator: "stage/topic" },
      { title: "提纲", locator: "stage/outline" },
      { title: "正文", locator: "stage/body" },
      { title: "访谈0", locator: "stage/stage_0" },
      { title: "AGENTS.md", locator: "agents_md/agents_md" },
      {
        title: "自媒体写作上下文（AGENTS.md）",
        locator: "agents_md/agents_md"
      },
      { title: "自媒体写作上下文", locator: "agents_md/agents_md" },
      { title: "写作上下文", locator: "agents_md/agents_md" }
    ]);
  });

  it("includes pending wemedia stage and context changes", () => {
    const workspace = article();
    const state = createWeMediaWorkspaceToolSharedState(workspace);
    const revision = createShortWorkspaceContentRevision("初稿。");
    state.pending.push(
      {
        toolCallId: "call-rename",
        target: {
          kind: "wemedia-stage-mutation",
          stageId: "body",
          title: "正文",
          beforeText: "初稿。",
          text: "初稿。",
          baseRevision: revision,
          meta: { title: "定稿" }
        }
      },
      {
        toolCallId: "call-create",
        target: {
          kind: "wemedia-stage-creation",
          stageId: "stage_new",
          title: "补充",
          description: "补写",
          content: "新增内容"
        }
      },
      {
        toolCallId: "call-context",
        target: {
          kind: "wemedia-writing-context-mutation",
          title: "自媒体写作上下文（AGENTS.md）",
          beforeText: workspace.agentsMd,
          text: "新的写作上下文。",
          baseRevision: workspace.agentsMdRevision ?? revision
        }
      }
    );
    const targets = weMediaReferenceTargets(state);
    expect(targets).toContainEqual({ title: "定稿", locator: "stage/body" });
    expect(targets).not.toContainEqual({
      title: "正文",
      locator: "stage/body"
    });
    expect(targets).toContainEqual({
      title: "补充",
      locator: "stage/stage_new"
    });
  });
});

describe("DW preset references against the long-form read tool", () => {
  const index = fixtureStoryPlotIndex();
  const executor = documentExecutor(index, {
    [index.characterFiles[0]!.coreProfile.id]: "核心档案正文。",
    [index.chapters[0]!.body.id]: "第一章正文。",
    [index.bookLine.id]: "故事线正文。"
  });
  const resolve = (...refs: (string | { ref: string; tail: number })[]) =>
    resolveDwPresetWorld(
      {
        characters: refs.map((ref) => ({
          kind: "ref",
          ...(typeof ref === "string" ? { ref } : ref)
        }))
      },
      {
        buildChildTools: () => longTools({ executor }),
        listReferenceTargets: (signal) =>
          longReferenceTargets(
            {
              workspace: workspace("long", "plot_design"),
              profile: profile("long"),
              sessionId: "session_targets",
              runId: "run_targets",
              executor
            },
            signal
          )
      }
    );

  it.each([
    ["林岚", "核心档案正文。"],
    ["character_alice/core_profile", "核心档案正文。"],
    ["character/character_alice/core_profile", "核心档案正文。"],
    ["chapter_one/body", "第一章正文。"],
    ["chapter/chapter_one/body", "第一章正文。"],
    ["chapter_card/chapter_one/body", "第一章正文。"],
    ["book_line", "故事线正文。"],
    ["book_line/book_line", "故事线正文。"]
  ])("reads %s", async (ref, text) => {
    expect(await resolve(ref)).toMatchObject({
      ok: true,
      pack: { characters: text }
    });
  });

  it.each([
    "volume/character_alice/core_profile",
    "character/character_missing/core_profile",
    "character/character_alice/core_profile/extra"
  ])("rejects %s and names the locator format", async (ref) => {
    const outcome = await resolve(ref);
    expect(outcome).toMatchObject({ ok: false });
    expect(outcome.ok ? "" : outcome.message).toContain(`引用「${ref}」找不到`);
    expect(outcome.ok ? "" : outcome.message).toContain("id[/document]");
  });

  it.each([
    ["character_alice", "core_profile"],
    ["character_alice", "relationships"],
    ["character_alice", "current_state"],
    ["character_alice", "history"],
    ["chapter_one", "card"],
    ["chapter_one", "body"],
    ["chapter_one", "character_state"],
    ["chapter_one", "handoff"],
    ["world_rules", undefined],
    ["agents_md", undefined]
  ])("accepts the title read shows for %s %s", async (id, document) => {
    const read = longTools({ executor }).find(({ name }) => name === "read")!;
    const shown = resultText(
      await read.execute("call-title", {
        id,
        ...(document ? { document } : {})
      })
    );
    const title = shown.slice(0, shown.indexOf(`（${id}`));
    expect(await resolve(title)).toEqual({
      ...(await resolve(document ? `${id}/${document}` : id))
    });
    expect(await resolve(title)).toMatchObject({ ok: true });
  });

  it("reads a list category's overview and items by the titles read shows", async () => {
    const worldIndex = fixtureWorldbuildingIndex();
    const targets = await longReferenceTargets({
      workspace: workspace("long", "worldbuilding"),
      profile: profile("long"),
      sessionId: "session_targets",
      runId: "run_targets",
      executor: documentExecutor(worldIndex)
    });
    expect(targets).toContainEqual({
      title: "魔法体系 / 概览",
      locator: "world_magic"
    });
    expect(targets).toContainEqual({
      title: "魔法体系 / 记忆代价",
      locator: "worlditem_memory"
    });
  });

  it("reads one document as often as a task references it", async () => {
    const outcome = await resolve(
      "林岚",
      "character/character_alice/core_profile",
      { ref: "character_alice/core_profile", tail: 3 }
    );
    expect(outcome).toMatchObject({ ok: true });
    expect(outcome.ok ? outcome.pack.characters : "").toBe(
      [
        "#### 林岚\n核心档案正文。",
        "#### character/character_alice/core_profile\n核心档案正文。",
        "#### character_alice/core_profile\n正文。"
      ].join("\n\n")
    );
  });
});
