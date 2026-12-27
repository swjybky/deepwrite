import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  detachedWindowPlacement,
  DetachedWindowStateStore
} from "./detached-window-state-store";

const primary = { x: 0, y: 30, width: 1920, height: 1050 };
const secondary = { x: -1440, y: 0, width: 1440, height: 900 };
const saved = { x: -1200, y: 70, width: 980, height: 720, maximized: true };

describe("detached display placement", () => {
  it("fills the space to the right of the host before using a second display", () => {
    const main = { ...primary, width: 1500 };
    const chat = detachedWindowPlacement(
      "more-feature:chat-assistant",
      undefined,
      main,
      primary,
      primary,
      [secondary]
    );
    expect(chat.bounds).toMatchObject({
      x: 1500,
      y: 30,
      width: 420,
      minWidth: 420
    });
    const teams = detachedWindowPlacement(
      "agent-teams",
      undefined,
      primary,
      primary,
      primary,
      [secondary]
    );
    expect(teams.bounds).toMatchObject({
      x: -1210,
      width: 980,
      height: 720,
      minWidth: 720
    });
  });
  it("preserves a negative display coordinate while the monitor remains attached", () => {
    const result = detachedWindowPlacement(
      "agent-teams",
      saved,
      primary,
      primary,
      primary,
      [secondary]
    );
    expect(result.bounds).toMatchObject({ x: -1200, y: 70 });
    expect(result.maximized).toBe(true);
  });
  it("moves disconnected, barely visible or oversized windows back into the primary work area", () => {
    for (const bounds of [
      saved,
      { ...saved, x: -119 },
      { ...saved, y: -1 },
      { ...saved, width: 8000, height: 4000 }
    ]) {
      const result = detachedWindowPlacement(
        "agent-teams",
        bounds,
        primary,
        primary,
        primary,
        []
      );
      expect(result.bounds.x).toBeGreaterThanOrEqual(primary.x);
      expect(result.bounds.y).toBeGreaterThanOrEqual(primary.y);
      expect(result.bounds.x + result.bounds.width).toBeLessThanOrEqual(
        primary.width
      );
      expect(result.bounds.y + result.bounds.height).toBeLessThanOrEqual(
        primary.height + primary.y
      );
    }
  });
});

it("keeps valid records, ignores malformed entries and batches independent move events", async () => {
  const dir = mkdtempSync(join(tmpdir(), "deepwrite-bounds-"));
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  });
  const file = join(dir, "detached-window-bounds.json");
  const chat = "more-feature:chat-assistant";
  writeFileSync(
    file,
    JSON.stringify({ "agent-teams": saved, [chat]: { ...saved, width: -1 } })
  );
  const store = new DetachedWindowStateStore(dir);
  expect(store.get(chat)).toBeUndefined();
  store.remember(chat, saved);
  vi.advanceTimersByTime(250);
  store.remember("agent-teams", { ...saved, x: 42 });
  vi.advanceTimersByTime(250);
  expect(new DetachedWindowStateStore(dir).get("agent-teams")).toEqual(saved);
  vi.advanceTimersByTime(50);
  await store.flush();
  const loaded = new DetachedWindowStateStore(dir);
  expect(loaded.get(chat)).toEqual(saved);
  expect(loaded.get("agent-teams")?.x).toBe(42);
});
