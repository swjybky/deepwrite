import type { LongFileId, MysteryDocumentTarget } from "@deepwrite/contracts";
import { mysteryDocumentTargetKey } from "@deepwrite/contracts/renderer";

export const MAX_FLOATING_DOCUMENTS = 3;
export const FLOATING_WINDOW_BASE_Z_INDEX = 80;
export const FLOATING_WINDOW_MIN_WIDTH = 300;
export const FLOATING_WINDOW_MIN_HEIGHT = 240;
export const FLOATING_WINDOW_DEFAULT_WIDTH = 460;
export const FLOATING_WINDOW_DEFAULT_HEIGHT = 540;
export const FLOATING_WINDOW_MIN_TOP = 38;
export const FLOATING_WINDOW_MIN_VISIBLE_HORIZONTAL = 240;
export const FLOATING_WINDOW_MIN_VISIBLE_HEADER = 44;
export const FLOATING_WINDOW_CASCADE_OFFSET = 32;

export type FloatingDocumentSource =
  | { kind: "catalog"; documentId: string }
  | { kind: "long"; bookId: string; fileId: LongFileId }
  | { kind: "mystery"; bookId: string; target: MysteryDocumentTarget };

export interface FloatingDocumentRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FloatingViewportSize {
  width: number;
  height: number;
}

export type FloatingResizeEdge =
  "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export interface FloatingDocumentWindow {
  key: string;
  source: FloatingDocumentSource;
  title: string;
  subtitle: string;
  readOnly: boolean;
  rect: FloatingDocumentRect;
  zIndex: number;
}

export interface FloatingDocumentWindowRequest {
  source: FloatingDocumentSource;
  title: string;
  subtitle?: string | undefined;
  readOnly?: boolean | undefined;
}

export type OpenFloatingDocumentResult =
  | { status: "opened"; window: FloatingDocumentWindow }
  | { status: "focused"; window: FloatingDocumentWindow }
  | { status: "limit_reached"; limit: number };

export type OpenFloatingWindowTransition =
  | {
      status: "opened";
      window: FloatingDocumentWindow;
      windows: FloatingDocumentWindow[];
    }
  | {
      status: "focused";
      window: FloatingDocumentWindow;
      windows: FloatingDocumentWindow[];
    }
  | {
      status: "limit_reached";
      limit: number;
      windows: FloatingDocumentWindow[];
    };

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function viewportMetrics(viewport: FloatingViewportSize) {
  const width = Math.max(1, Math.round(viewport.width));
  const height = Math.max(1, Math.round(viewport.height));
  const minTop = Math.min(
    FLOATING_WINDOW_MIN_TOP,
    Math.max(0, height - Math.min(FLOATING_WINDOW_MIN_VISIBLE_HEADER, height))
  );
  const maxWidth = width;
  const maxHeight = Math.max(1, height - minTop);
  const minWidth = Math.min(FLOATING_WINDOW_MIN_WIDTH, maxWidth);
  const minHeight = Math.min(FLOATING_WINDOW_MIN_HEIGHT, maxHeight);
  return {
    viewportWidth: width,
    viewportHeight: height,
    minTop,
    maxWidth,
    maxHeight,
    minWidth,
    minHeight
  };
}

export function floatingDocumentKey(source: FloatingDocumentSource): string {
  switch (source.kind) {
    case "catalog":
      return `catalog:${source.documentId}`;
    case "long":
      return `long:${source.bookId}\0${source.fileId}`;
    case "mystery":
      return `mystery:${source.bookId}\0${mysteryDocumentTargetKey(source.target)}`;
  }
}

export function cloneFloatingSource(
  source: FloatingDocumentSource
): FloatingDocumentSource {
  if (source.kind === "mystery") {
    return {
      kind: "mystery",
      bookId: source.bookId,
      target: { ...source.target }
    };
  }
  return { ...source };
}

export function clampFloatingRect(
  rect: FloatingDocumentRect,
  viewport: FloatingViewportSize
): FloatingDocumentRect {
  const {
    viewportWidth,
    viewportHeight,
    minTop,
    maxWidth,
    maxHeight,
    minWidth,
    minHeight
  } = viewportMetrics(viewport);

  const width = clampNumber(Math.round(rect.width), minWidth, maxWidth);
  const height = clampNumber(Math.round(rect.height), minHeight, maxHeight);
  const minVisibleHorizontal = Math.min(
    FLOATING_WINDOW_MIN_VISIBLE_HORIZONTAL,
    width
  );
  const minVisibleHeader = Math.min(FLOATING_WINDOW_MIN_VISIBLE_HEADER, height);
  const minX = minVisibleHorizontal - width;
  const maxX = viewportWidth - minVisibleHorizontal;
  const maxY = Math.max(minTop, viewportHeight - minVisibleHeader);

  return {
    x: clampNumber(Math.round(rect.x), minX, maxX),
    y: clampNumber(Math.round(rect.y), minTop, maxY),
    width,
    height
  };
}

function clampInitialFloatingRect(
  rect: FloatingDocumentRect,
  viewport: FloatingViewportSize
): FloatingDocumentRect {
  const {
    viewportWidth,
    viewportHeight,
    minTop,
    maxWidth,
    maxHeight,
    minWidth,
    minHeight
  } = viewportMetrics(viewport);
  const width = clampNumber(Math.round(rect.width), minWidth, maxWidth);
  const height = clampNumber(Math.round(rect.height), minHeight, maxHeight);
  const horizontalMargin = width <= viewportWidth - 24 ? 12 : 0;
  const bottomMargin = height <= maxHeight - 16 ? 16 : 0;
  const minX = horizontalMargin;
  const maxX = Math.max(minX, viewportWidth - width - horizontalMargin);
  const maxY = Math.max(minTop, viewportHeight - height - bottomMargin);
  return clampFloatingRect(
    {
      x: clampNumber(Math.round(rect.x), minX, maxX),
      y: clampNumber(Math.round(rect.y), minTop, maxY),
      width,
      height
    },
    viewport
  );
}

export function computeInitialFloatingRect(
  existingWindows: readonly FloatingDocumentWindow[],
  viewport: FloatingViewportSize
): FloatingDocumentRect {
  const { viewportWidth, viewportHeight, minTop, maxWidth, maxHeight } =
    viewportMetrics(viewport);
  const width = Math.min(FLOATING_WINDOW_DEFAULT_WIDTH, maxWidth);
  const height = Math.min(FLOATING_WINDOW_DEFAULT_HEIGHT, maxHeight);

  // Position to the left/center-left so the main right-side editor stays visible for side-by-side writing.
  const baseX = Math.max(24, Math.round((viewportWidth - width) * 0.34));
  const baseY = Math.max(
    minTop + 24,
    Math.round((viewportHeight - height) * 0.22)
  );

  for (let step = 0; step <= existingWindows.length; step += 1) {
    const candidate = clampInitialFloatingRect(
      {
        x: baseX + step * FLOATING_WINDOW_CASCADE_OFFSET,
        y: baseY + step * FLOATING_WINDOW_CASCADE_OFFSET,
        width,
        height
      },
      viewport
    );
    const collides = existingWindows.some(
      (win) =>
        Math.abs(win.rect.x - candidate.x) < 16 &&
        Math.abs(win.rect.y - candidate.y) < 16
    );
    if (!collides) return candidate;
  }

  return clampInitialFloatingRect(
    {
      x: baseX + existingWindows.length * FLOATING_WINDOW_CASCADE_OFFSET,
      y: baseY + existingWindows.length * FLOATING_WINDOW_CASCADE_OFFSET,
      width,
      height
    },
    viewport
  );
}

export function resizeFloatingRect(
  startRect: FloatingDocumentRect,
  edge: FloatingResizeEdge,
  deltaX: number,
  deltaY: number,
  viewport: FloatingViewportSize
): FloatingDocumentRect {
  const {
    viewportWidth,
    viewportHeight,
    minTop,
    maxWidth,
    maxHeight,
    minWidth,
    minHeight
  } = viewportMetrics(viewport);

  let left = Math.round(startRect.x);
  let top = Math.round(startRect.y);
  let right = Math.round(startRect.x + startRect.width);
  let bottom = Math.round(startRect.y + startRect.height);

  const dx = Math.round(deltaX);
  const dy = Math.round(deltaY);

  if (edge.includes("w")) {
    const maxLeft = right - minWidth;
    const minLeft = Math.min(
      maxLeft,
      Math.max(Math.min(0, left), right - maxWidth)
    );
    left = clampNumber(left + dx, minLeft, maxLeft);
  } else if (edge.includes("e")) {
    const minRight = left + minWidth;
    const maxRight = Math.max(
      minRight,
      Math.min(Math.max(viewportWidth, right), left + maxWidth)
    );
    right = clampNumber(right + dx, minRight, maxRight);
  }

  if (edge.includes("n")) {
    const maxTop = bottom - minHeight;
    const minTopBound = Math.min(maxTop, Math.max(minTop, bottom - maxHeight));
    top = clampNumber(top + dy, minTopBound, maxTop);
  } else if (edge.includes("s")) {
    const minBottom = top + minHeight;
    const maxBottom = Math.max(
      minBottom,
      Math.min(Math.max(viewportHeight, bottom), top + maxHeight)
    );
    bottom = clampNumber(bottom + dy, minBottom, maxBottom);
  }

  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top
  };
}

export function normalizeFloatingZIndices(
  windows: readonly FloatingDocumentWindow[]
): FloatingDocumentWindow[] {
  return windows.map((win, index) => ({
    ...win,
    zIndex: FLOATING_WINDOW_BASE_Z_INDEX + index
  }));
}

export function focusFloatingWindow(
  windows: readonly FloatingDocumentWindow[],
  key: string
): FloatingDocumentWindow[] {
  const target = windows.find((win) => win.key === key);
  if (!target) return [...windows];
  const reordered = [...windows.filter((win) => win.key !== key), target];
  return normalizeFloatingZIndices(reordered);
}

export function openOrFocusFloatingWindow(
  windows: readonly FloatingDocumentWindow[],
  request: FloatingDocumentWindowRequest,
  viewport: FloatingViewportSize
): OpenFloatingWindowTransition {
  const key = floatingDocumentKey(request.source);
  const existing = windows.find((win) => win.key === key);
  if (existing) {
    const updated: FloatingDocumentWindow = {
      ...existing,
      source: cloneFloatingSource(request.source),
      title: request.title,
      subtitle: request.subtitle ?? existing.subtitle,
      readOnly: request.readOnly ?? existing.readOnly,
      rect: clampFloatingRect(existing.rect, viewport)
    };
    const nextWindows = normalizeFloatingZIndices([
      ...windows.filter((win) => win.key !== key),
      updated
    ]);
    const focused = nextWindows[nextWindows.length - 1]!;
    return { status: "focused", window: focused, windows: nextWindows };
  }

  if (windows.length >= MAX_FLOATING_DOCUMENTS) {
    return {
      status: "limit_reached",
      limit: MAX_FLOATING_DOCUMENTS,
      windows: [...windows]
    };
  }

  const created: FloatingDocumentWindow = {
    key,
    source: cloneFloatingSource(request.source),
    title: request.title,
    subtitle: request.subtitle ?? "",
    readOnly: Boolean(request.readOnly),
    rect: computeInitialFloatingRect(windows, viewport),
    zIndex: FLOATING_WINDOW_BASE_Z_INDEX + windows.length
  };
  const nextWindows = normalizeFloatingZIndices([...windows, created]);
  const opened = nextWindows[nextWindows.length - 1]!;
  return { status: "opened", window: opened, windows: nextWindows };
}

export function moveFloatingWindow(
  windows: readonly FloatingDocumentWindow[],
  key: string,
  rect: FloatingDocumentRect,
  viewport: FloatingViewportSize
): FloatingDocumentWindow[] {
  const clamped = clampFloatingRect(rect, viewport);
  return windows.map((win) =>
    win.key === key ? { ...win, rect: clamped } : win
  );
}

export function closeFloatingWindow(
  windows: readonly FloatingDocumentWindow[],
  key: string
): FloatingDocumentWindow[] {
  return normalizeFloatingZIndices(windows.filter((win) => win.key !== key));
}

export function clampAllFloatingWindows(
  windows: readonly FloatingDocumentWindow[],
  viewport: FloatingViewportSize
): FloatingDocumentWindow[] {
  return normalizeFloatingZIndices(
    windows.map((win) => ({
      ...win,
      rect: clampFloatingRect(win.rect, viewport)
    }))
  );
}
