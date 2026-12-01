import { describe, expect, it } from "vitest";
import { longReferenceTargets } from "./long-agent-tools/reference-targets";
import { writingReferenceTargets } from "./short-agent-tools/reference-targets";
import { createShortWorkspaceToolSharedState } from "./short-agent-tools";
import { shortWorkspace } from "./short-agent-tools.test-support";
import {
  documentExecutor,
  fixtureStoryPlotIndex,
  profile,
  twoWrittenChaptersIndex,
  workspace
} from "./long-agent-tools.test-support";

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
});
