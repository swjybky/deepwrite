import { describe, expect, it } from "vitest";
import {
  nextFollowMode,
  readAloudSource,
  readingParagraph,
  readingScrollTarget
} from "./readAloud";

describe("read-aloud source positions", () => {
  it("retains original UTF-16 offsets across leading whitespace and repeated lines", () => {
    const content = "\n  海🌊。\n\n海🌊。\n天亮了";
    const source = readAloudSource(content);
    expect(source).toEqual({
      text: content.trim(),
      start: 3,
      selection: false
    });
    const second = source.text.lastIndexOf("海");
    expect(readingParagraph(content, source.start + second)).toEqual({
      start: 9,
      end: 13
    });
    expect(readingParagraph(content, content.length - 1)).toEqual({
      start: 14,
      end: content.length
    });
    expect(readingParagraph(content, content.length)).toBeUndefined();
  });

  it("maps a partial selection to its containing paragraph, then advances to the next", () => {
    const content = "回声。\n风中  回声。\n雾散了。";
    const selected = readAloudSource(content, {
      start: 6,
      end: content.length - 1
    });
    expect(selected.text).toBe("回声。\n雾散了");
    expect(selected.selection).toBe(true);
    expect(readingParagraph(content, selected.start)).toEqual({
      start: 4,
      end: 11
    });
    expect(readingParagraph(content, selected.start + 4)).toEqual({
      start: 12,
      end: 16
    });
    expect(readAloudSource(content, { start: 6, end: 8 })).toEqual(
      readAloudSource(content)
    );
  });
});

describe("read-aloud following", () => {
  it("keeps the current viewport until the next paragraph approaches an edge", () => {
    const viewport = { scrollTop: 500, clientHeight: 500, scrollHeight: 1500 };
    expect(readingScrollTarget(viewport, 620, 720)).toBeUndefined();
    expect(readingScrollTarget(viewport, 910, 990)).toBe(750);
    expect(readingScrollTarget(viewport, 50, 80)).toBe(0);
    expect(readingScrollTarget(viewport, 1450, 1490)).toBe(1000);
  });

  it("distinguishes smooth scroll events from manual scrolling", () => {
    const moving = nextFollowMode("following", "follow");
    expect(nextFollowMode(moving, "scroll")).toBe("scrolling");
    expect(nextFollowMode(moving, "scrollend")).toBe("following");
    expect(nextFollowMode("following", "scroll")).toBe("manual");
  });

  it("keeps manual control across interrupted animations and new paragraphs until explicitly resumed", () => {
    let mode = nextFollowMode("scrolling", "user");
    for (const event of ["scroll", "scrollend", "follow", "follow"] as const) {
      mode = nextFollowMode(mode, event);
      expect(mode).toBe("manual");
    }
    expect(nextFollowMode(mode, "resume")).toBe("following");
  });
});
