import { mkdtemp, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { SharedAssetSyncHub, type Subscriber } from "./shared-asset-hub";
import { BookFolder } from "./path-guard";
import { sha } from "./projection";
import type { VirtualDirectoryConflict } from "@deepwrite/contracts";
let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "vd-hub-")));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});
const key = "material:lib:item";
function subscriber(
  bookId: string,
  conflict: (c: VirtualDirectoryConflict) => void
): Subscriber {
  const folder = new BookFolder(join(root, bookId));
  return {
    folder,
    bookId,
    file: {
      assetKey: key,
      target: { kind: "material", libraryId: "lib", entryId: "item" },
      path: "active/materials/entry.md",
      text: "truth",
      revision: "r2"
    },
    syncedSha256: sha("before"),
    write: (file) => folder.write(file.path, file.text),
    conflict
  };
}
it("serializes same-key writes without blocking unrelated resources", async () => {
  const hub = new SharedAssetSyncHub();
  const order: string[] = [];
  let release!: () => void;
  const hold = new Promise<void>((r) => {
    release = r;
  });
  const first = hub.serialize(key, async () => {
    order.push("a");
    await hold;
  });
  const second = hub.serialize(key, async () => {
    order.push("b");
  });
  await hub.serialize("team:other", async () => {
    order.push("c");
  });
  expect(order).toEqual(["a", "c"]);
  release();
  await Promise.all([first, second]);
  expect(order).toEqual(["a", "c", "b"]);
});
it.each(["use-local", "keep-truth"] as const)(
  "preserves concurrent writes and resolves using %s",
  async (choice) => {
    const hub = new SharedAssetSyncHub();
    const conflicts: VirtualDirectoryConflict[] = [];
    const [a, b] = [
      subscriber("a", vi.fn()),
      subscriber("b", (c) => conflicts.push(c))
    ];
    for (const sub of [a, b]) {
      hub.subscribe(sub);
      await sub.folder.write(sub.file.path, sub === a ? "before" : "local");
    }
    await hub.broadcast(key, "A");
    for (const sub of [a, b])
      expect(await sub.folder.read(sub.file.path)).toBe("truth");
    const conflict = conflicts[0]!;
    expect(conflict.conflictCopyRelPath).toMatch(
      /conflicts\/.*\.conflict-\d{8}-\d{6}\.md/u
    );
    expect(await b.folder.read(conflict.conflictCopyRelPath)).toBe("local");
    const write = vi.fn(async () => ({}));
    await hub.resolve(b, conflict, choice, write);
    if (choice === "use-local")
      expect(write).toHaveBeenCalledWith(
        "write_entry",
        expect.objectContaining({ content: "local", baseRevision: "r2" })
      );
    else expect(write).not.toHaveBeenCalled();
    expect(await b.folder.read(conflict.conflictCopyRelPath)).toBeNull();
  }
);
it.each(["team", "preset"] as const)(
  "quarantines malformed %s JSON before store access",
  async (kind) => {
    const hub = new SharedAssetSyncHub(),
      sub = subscriber("b", vi.fn());
    sub.file = {
      path: "library/" + kind + ".json",
      text: '{"valid":true}',
      revision: "1",
      assetKey: kind === "team" ? "team:a" : "preset:a",
      target: kind === "team" ? { kind, teamId: "a" } : { kind, presetId: "a" }
    };
    const write = vi.fn();
    await sub.folder.write(sub.file.path, "{");
    expect(await hub.commit(sub, "{", write)).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(await sub.folder.read(sub.file.path)).toBe(sub.file.text);
    const notice = JSON.parse(
      (await sub.folder.read(".deepwrite/notices.jsonl"))!
    ) as { copy: string };
    expect(notice.copy).toMatch(/\.invalid-.*\.json$/u);
    expect(await sub.folder.read(notice.copy)).toBe("{");
  }
);
it("intercepts a six-file deletion spread across two subscribers of one library", async () => {
  const hub = new SharedAssetSyncHub();
  const files = (start: number) =>
    Array.from({ length: 3 }, (_, i) => ({
      path: "library/materials/" + (i + start) + ".md",
      text: "",
      target: {
        kind: "material" as const,
        libraryId: "lib",
        entryId: String(i + start)
      }
    }));
  const first = vi.fn(async () => {}),
    second = vi.fn(async () => {});
  expect(await hub.checkDeletions("a", files(0), first, 0)).toBe(false);
  expect(await hub.checkDeletions("b", files(3), second, 2999)).toBe(true);
  expect(first).toHaveBeenCalledOnce();
  expect(second).toHaveBeenCalledOnce();
});

it.each(["truth", "local", "revision", "discard"])(
  "requires a new conflict review when %s changes",
  async (side) => {
    const hub = new SharedAssetSyncHub();
    const conflicts: VirtualDirectoryConflict[] = [];
    const sub = subscriber("a", (c) => conflicts.push(c));
    hub.subscribe(sub);
    await sub.folder.write(sub.file.path, "local");
    await hub.broadcast(key);
    const conflict = conflicts[0]!;
    if (side === "truth") sub.file.text = "newer";
    if (side === "revision") sub.file.revision = "r3";
    if (side === "local" || side === "discard")
      await sub.folder.write(conflict.conflictCopyRelPath, "edited");
    const write = vi.fn();
    const updated = await hub.resolve(
      sub,
      conflict,
      side === "discard" ? "keep-truth" : "use-local",
      write
    );
    expect(write).not.toHaveBeenCalled();
    expect(updated).toMatchObject({
      localText: side === "local" || side === "discard" ? "edited" : "local",
      truthText: sub.file.text
    });
    expect(updated?.id).not.toBe(conflict.id);
    expect(await sub.folder.read(conflict.conflictCopyRelPath)).not.toBeNull();
  }
);
