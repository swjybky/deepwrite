import { writeJsonAtomic } from "@deepwrite/shared/node";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DetachedWindowKeySchema,
  type DetachedWindowKey
} from "@deepwrite/contracts";
import type { Rectangle } from "electron";
import { z } from "zod";

const boundsSchema = z.strictObject({
  x: z.int32(),
  y: z.int32(),
  width: z.int32().positive(),
  height: z.int32().positive(),
  maximized: z.boolean().default(false)
});
type Bounds = z.infer<typeof boundsSchema>;

function sizes(key: DetachedWindowKey) {
  if (key === "agent-teams")
    return { width: 980, height: 720, minWidth: 720, minHeight: 540 };
  if (key === "more-feature:chat-assistant")
    return { width: 520, height: 740, minWidth: 420, minHeight: 520 };
  return { width: 960, height: 720, minWidth: 680, minHeight: 520 };
}

function hasVisibleTitleBar(bounds: Bounds, area: Rectangle): boolean {
  const left = Math.max(area.x, bounds.x);
  const right = Math.min(area.x + area.width, bounds.x + bounds.width);
  return (
    right - left >= 120 &&
    bounds.y >= area.y &&
    bounds.y + 36 <= area.y + area.height
  );
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max));
}

export function detachedWindowPlacement(
  key: DetachedWindowKey,
  saved: Bounds | undefined,
  main: Rectangle,
  host: Rectangle,
  primary: Rectangle,
  others: Rectangle[]
) {
  const defaults = sizes(key);
  const adjacentX = main.x + main.width;
  const remaining = host.x + host.width - adjacentX;
  const adjacent = !saved && remaining >= defaults.minWidth;
  const visible =
    saved && [host, ...others].find((area) => hasVisibleTitleBar(saved, area));
  const area = saved
    ? (visible ?? primary)
    : adjacent
      ? host
      : (others[0] ?? host);
  const minWidth = Math.min(area.width, defaults.minWidth);
  const minHeight = Math.min(area.height, defaults.minHeight);
  const width = clamp(
    saved?.width ?? defaults.width,
    minWidth,
    adjacent ? remaining : area.width
  );
  const height = clamp(
    saved?.height ?? defaults.height,
    minHeight,
    area.height
  );
  const offset = area === host ? 36 : 0;
  const x =
    saved?.x ??
    (adjacent
      ? adjacentX
      : area.x + Math.round((area.width - width) / 2) + offset);
  const y =
    saved?.y ??
    (adjacent
      ? main.y
      : area.y + Math.round((area.height - height) / 2) + offset);
  return {
    bounds: {
      x: clamp(x, area.x, area.x + area.width - width),
      y: clamp(y, area.y, area.y + area.height - height),
      width,
      height,
      minWidth,
      minHeight
    },
    maximized: saved?.maximized ?? false
  };
}

export class DetachedWindowStateStore {
  private readonly file: string;
  private readonly entries = new Map<DetachedWindowKey, Bounds>();
  private pending: NodeJS.Timeout | undefined;
  private writes = Promise.resolve();

  constructor(directory: string) {
    this.file = join(directory, "detached-window-bounds.json");
    try {
      const raw: unknown = JSON.parse(readFileSync(this.file, "utf8"));
      if (!raw || typeof raw !== "object") return;
      for (const [name, value] of Object.entries(raw)) {
        const key = DetachedWindowKeySchema.safeParse(name);
        const bounds = boundsSchema.safeParse(value);
        if (key.success && bounds.success)
          this.entries.set(key.data, bounds.data);
      }
    } catch {
      // A new or malformed geometry file should never prevent opening a window.
    }
  }

  get(key: DetachedWindowKey) {
    return this.entries.get(key);
  }

  remember(key: DetachedWindowKey, bounds: Bounds): void {
    this.entries.set(key, bounds);
    clearTimeout(this.pending);
    this.pending = setTimeout(() => void this.flush(), 300);
    this.pending.unref();
  }

  flush(): Promise<void> {
    if (!this.pending) return this.writes;
    clearTimeout(this.pending);
    this.pending = undefined;
    const snapshot = Object.fromEntries(this.entries);
    this.writes = this.writes
      .then(() => writeJsonAtomic(this.file, snapshot))
      .catch(() => {
        console.warn("Unable to save detached window bounds.");
      });
    return this.writes;
  }
}
