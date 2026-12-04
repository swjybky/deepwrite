import type { LongFileId, MysteryDocumentTarget } from "@deepwrite/contracts";
import { describe, expect, it } from "vitest";
import {
  FLOATING_WINDOW_BASE_Z_INDEX,
  FLOATING_WINDOW_MIN_HEIGHT,
  FLOATING_WINDOW_MIN_TOP,
  FLOATING_WINDOW_MIN_VISIBLE_HEADER,
  FLOATING_WINDOW_MIN_VISIBLE_HORIZONTAL,
  FLOATING_WINDOW_MIN_WIDTH,
  MAX_FLOATING_DOCUMENTS,
  clampAllFloatingWindows,
  clampFloatingRect,
  closeFloatingWindow,
  floatingDocumentKey,
  focusFloatingWindow,
  moveFloatingWindow,
  normalizeFloatingZIndices,
  openOrFocusFloatingWindow,
  resizeFloatingRect,
  type FloatingDocumentSource,
  type FloatingDocumentWindow
} from "./floatingDocuments";

const VIEWPORT = { width: 1440, height: 900 };

function catalogSource(id: string): FloatingDocumentSource {
  return { kind: "catalog", documentId: id };
}

describe("floatingDocuments domain state", () => {
  it("builds stable distinct keys across catalog, long, and mystery sources", () => {
    const longId = "file_chapter_1:body" as LongFileId;
    const mysteryTarget: MysteryDocumentTarget = {
      kind: "player_act",
      roleId: "r1",
      actId: "a1",
      document: "body"
    };
    const keys = [
      floatingDocumentKey(catalogSource("doc-1")),
      floatingDocumentKey({
        kind: "long",
        bookId: "longbook_1",
        fileId: longId
      }),
      floatingDocumentKey({
        kind: "mystery",
        bookId: "mystery-1",
        target: mysteryTarget
      })
    ];
    expect(new Set(keys).size).toBe(3);
  });

  it("opens new floating windows, focuses duplicates without opening a second copy, and updates metadata", () => {
    let windows: FloatingDocumentWindow[] = [];

    const first = openOrFocusFloatingWindow(
      windows,
      {
        source: catalogSource("doc-1"),
        title: "Chapter 1",
        subtitle: "Book A",
        readOnly: false
      },
      VIEWPORT
    );
    expect(first.status).toBe("opened");
    if (first.status !== "opened") return;
    windows = first.windows;
    expect(windows).toHaveLength(1);
    expect(first.window.zIndex).toBe(FLOATING_WINDOW_BASE_Z_INDEX);

    const second = openOrFocusFloatingWindow(
      windows,
      {
        source: catalogSource("doc-2"),
        title: "Chapter 2",
        subtitle: "Book A"
      },
      VIEWPORT
    );
    expect(second.status).toBe("opened");
    if (second.status !== "opened") return;
    windows = second.windows;
    expect(windows).toHaveLength(2);
    expect(windows[0]!.zIndex).toBe(80);
    expect(windows[1]!.zIndex).toBe(81);
    expect(windows[1]!.rect.x).not.toBe(windows[0]!.rect.x);
    expect(windows[1]!.rect.y).not.toBe(windows[0]!.rect.y);

    const refocused = openOrFocusFloatingWindow(
      windows,
      {
        source: catalogSource("doc-1"),
        title: "Chapter 1 (Edited)",
        subtitle: "Book A / Draft",
        readOnly: true
      },
      VIEWPORT
    );
    expect(refocused.status).toBe("focused");
    if (refocused.status !== "focused") return;
    expect(refocused.windows).toHaveLength(2);
    expect(refocused.window.title).toBe("Chapter 1 (Edited)");
    expect(refocused.window.subtitle).toBe("Book A / Draft");
    expect(refocused.window.readOnly).toBe(true);
    expect(refocused.window.zIndex).toBe(81);
    expect(refocused.windows.map((w) => w.key)).toEqual([
      floatingDocumentKey(catalogSource("doc-2")),
      floatingDocumentKey(catalogSource("doc-1"))
    ]);
  });

  it("enforces MAX_FLOATING_DOCUMENTS=3 without evicting existing windows and frees a slot after closing", () => {
    let windows: FloatingDocumentWindow[] = [];
    for (const id of ["d1", "d2", "d3"]) {
      const res = openOrFocusFloatingWindow(
        windows,
        { source: catalogSource(id), title: id },
        VIEWPORT
      );
      expect(res.status).toBe("opened");
      windows = res.windows;
    }
    expect(windows).toHaveLength(MAX_FLOATING_DOCUMENTS);

    const blocked = openOrFocusFloatingWindow(
      windows,
      { source: catalogSource("d4"), title: "d4" },
      VIEWPORT
    );
    expect(blocked.status).toBe("limit_reached");
    if (blocked.status === "limit_reached") {
      expect(blocked.limit).toBe(3);
    }
    expect(blocked.windows).toHaveLength(3);
    expect(blocked.windows.map((w) => w.title)).toEqual(["d1", "d2", "d3"]);

    // Focusing an already-open document still succeeds when at capacity
    const focusExisting = openOrFocusFloatingWindow(
      windows,
      { source: catalogSource("d1"), title: "d1" },
      VIEWPORT
    );
    expect(focusExisting.status).toBe("focused");
    expect(focusExisting.windows).toHaveLength(3);

    // Closing one window allows opening a 4th document
    windows = closeFloatingWindow(
      windows,
      floatingDocumentKey(catalogSource("d2"))
    );
    expect(windows).toHaveLength(2);
    expect(windows.map((w) => w.zIndex)).toEqual([80, 81]);

    const openedAfterClose = openOrFocusFloatingWindow(
      windows,
      { source: catalogSource("d4"), title: "d4" },
      VIEWPORT
    );
    expect(openedAfterClose.status).toBe("opened");
    expect(openedAfterClose.windows).toHaveLength(3);
    expect(openedAfterClose.windows.map((w) => w.zIndex)).toEqual([80, 81, 82]);
  });

  it("keeps z-indices bounded in [80, 84] when focusing windows repeatedly", () => {
    let windows: FloatingDocumentWindow[] = [];
    for (const id of ["a", "b", "c"]) {
      windows = openOrFocusFloatingWindow(
        windows,
        { source: catalogSource(id), title: id },
        VIEWPORT
      ).windows;
    }

    for (const id of ["a", "b", "a", "c", "b", "a"]) {
      windows = focusFloatingWindow(
        windows,
        floatingDocumentKey(catalogSource(id))
      );
      const zIndices = windows.map((w) => w.zIndex);
      expect(zIndices).toEqual([80, 81, 82]);
      expect(Math.min(...zIndices)).toBeGreaterThanOrEqual(80);
      expect(Math.max(...zIndices)).toBeLessThanOrEqual(84);
      expect(windows[windows.length - 1]!.key).toBe(
        floatingDocumentKey(catalogSource(id))
      );
    }

    const normalized = normalizeFloatingZIndices(windows);
    expect(normalized.map((w) => w.zIndex)).toEqual([80, 81, 82]);
  });

  it("clamps dragged rects within visible viewport bounds and re-clamps when viewport shrinks", () => {
    const tooFarLeft = clampFloatingRect(
      { x: -900, y: 10, width: 460, height: 540 },
      VIEWPORT
    );
    expect(tooFarLeft.x + tooFarLeft.width).toBe(
      FLOATING_WINDOW_MIN_VISIBLE_HORIZONTAL
    );
    expect(tooFarLeft.y).toBe(FLOATING_WINDOW_MIN_TOP);

    const tooFarRight = clampFloatingRect(
      { x: 2000, y: 2000, width: 460, height: 540 },
      VIEWPORT
    );
    expect(tooFarRight.x).toBe(
      VIEWPORT.width - FLOATING_WINDOW_MIN_VISIBLE_HORIZONTAL
    );
    expect(tooFarRight.y).toBe(
      VIEWPORT.height - FLOATING_WINDOW_MIN_VISIBLE_HEADER
    );

    const opened = openOrFocusFloatingWindow(
      [],
      { source: catalogSource("doc"), title: "Doc" },
      VIEWPORT
    ).windows;
    const moved = moveFloatingWindow(
      opened,
      floatingDocumentKey(catalogSource("doc")),
      { x: 1200, y: 780, width: 460, height: 540 },
      VIEWPORT
    );
    const shrunk = clampAllFloatingWindows(moved, { width: 800, height: 500 });
    expect(shrunk[0]!.rect.x).toBeLessThanOrEqual(
      800 - FLOATING_WINDOW_MIN_VISIBLE_HORIZONTAL
    );
    expect(shrunk[0]!.rect.y).toBeLessThanOrEqual(
      500 - FLOATING_WINDOW_MIN_VISIBLE_HEADER
    );
    expect(shrunk[0]!.rect.height).toBeLessThanOrEqual(
      500 - FLOATING_WINDOW_MIN_TOP
    );
  });

  it("resizes in all 8 directions while enforcing min/max bounds and anchoring opposite edges on N/W drags", () => {
    const startRect = { x: 300, y: 200, width: 460, height: 500 };
    const startRight = startRect.x + startRect.width;
    const startBottom = startRect.y + startRect.height;

    // West drag inward past min width: right edge stays pinned
    const westMin = resizeFloatingRect(startRect, "w", 400, 0, VIEWPORT);
    expect(westMin.width).toBe(FLOATING_WINDOW_MIN_WIDTH);
    expect(westMin.x + westMin.width).toBe(startRight);

    // West drag outward past left viewport edge: left stops at 0, right stays pinned
    const westMax = resizeFloatingRect(startRect, "w", -500, 0, VIEWPORT);
    expect(westMax.x).toBe(0);
    expect(westMax.x + westMax.width).toBe(startRight);

    // North drag downward past min height: bottom edge stays pinned
    const northMin = resizeFloatingRect(startRect, "n", 0, 500, VIEWPORT);
    expect(northMin.height).toBe(FLOATING_WINDOW_MIN_HEIGHT);
    expect(northMin.y + northMin.height).toBe(startBottom);

    // North drag upward past MIN_TOP: top stops at MIN_TOP, bottom stays pinned
    const northMax = resizeFloatingRect(startRect, "n", 0, -500, VIEWPORT);
    expect(northMax.y).toBe(FLOATING_WINDOW_MIN_TOP);
    expect(northMax.y + northMax.height).toBe(startBottom);

    // North-West corner resize anchors bottom-right
    const nw = resizeFloatingRect(startRect, "nw", 300, 400, VIEWPORT);
    expect(nw.width).toBe(FLOATING_WINDOW_MIN_WIDTH);
    expect(nw.height).toBe(FLOATING_WINDOW_MIN_HEIGHT);
    expect(nw.x + nw.width).toBe(startRight);
    expect(nw.y + nw.height).toBe(startBottom);

    // South-East corner resize anchors top-left
    const se = resizeFloatingRect(startRect, "se", -400, -400, VIEWPORT);
    expect(se.x).toBe(startRect.x);
    expect(se.y).toBe(startRect.y);
    expect(se.width).toBe(FLOATING_WINDOW_MIN_WIDTH);
    expect(se.height).toBe(FLOATING_WINDOW_MIN_HEIGHT);

    // North-East corner anchors bottom-left
    const ne = resizeFloatingRect(startRect, "ne", 100, -50, VIEWPORT);
    expect(ne.x).toBe(startRect.x);
    expect(ne.y + ne.height).toBe(startBottom);
    expect(ne.width).toBe(560);
    expect(ne.height).toBe(550);

    // South-West corner anchors top-right
    const sw = resizeFloatingRect(startRect, "sw", -60, 80, VIEWPORT);
    expect(sw.x + sw.width).toBe(startRight);
    expect(sw.y).toBe(startRect.y);
    expect(sw.width).toBe(520);
    expect(sw.height).toBe(580);
  });
});
