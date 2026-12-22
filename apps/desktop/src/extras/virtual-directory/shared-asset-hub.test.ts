import { mkdtemp, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  recordConflict,
  SharedAssetSyncHub,
  type Subscriber
} from "./shared-asset-hub";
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
      target: { kind: "document", documentId: "draft" },
      path: "book/draft/page.md",
      text: "truth",
      revision: "r2"
    },
    syncedSha256: sha("before"),
    write: (file) => folder.write(file.path, file.text),
    conflict
  };
}
it("restores shared resources while keeping unsynced edits outside the write path", async () => {
  const hub = new SharedAssetSyncHub();
  const sub = subscriber("a", vi.fn());
  sub.file = {
    assetKey: key,
    path: "active/materials/entry.md",
    text: "truth",
    revision: "r2"
  };
  hub.subscribe(sub);
  await sub.folder.write(sub.file.path, "local");
  await hub.broadcast(key);
  expect(await sub.folder.read(sub.file.path)).toBe("truth");
  expect(sub.conflict).not.toHaveBeenCalled();
  const notice = JSON.parse(
    (await sub.folder.read(".deepwrite/notices.jsonl"))!
  ) as { copy: string };
  expect(await sub.folder.read(notice.copy)).toBe("local");
  const legacy: VirtualDirectoryConflict = {
    id: "old",
    bookId: sub.bookId,
    assetKey: key,
    relPath: sub.file.path,
    conflictCopyRelPath: notice.copy,
    localText: "local",
    truthText: sub.file.text,
    truthRevision: sub.file.revision,
    detectedAt: new Date().toISOString()
  };
  const write = vi.fn();
  await expect(hub.resolve(sub, legacy, "use-local", write)).rejects.toThrow(
    "Read-only"
  );
  expect(await sub.folder.read(notice.copy)).toBe("local");
  expect(write).not.toHaveBeenCalled();
});
it.each(["use-local", "keep-truth"] as const)(
  "preserves concurrent writes and resolves using %s",
  async (choice) => {
    const hub = new SharedAssetSyncHub();
    const conflicts: VirtualDirectoryConflict[] = [];
    const b = subscriber("b", (c) => conflicts.push(c));
    await recordConflict(b, "local");
    const conflict = conflicts[0]!;
    expect(conflict.conflictCopyRelPath).toMatch(
      /conflicts\/.*\.conflict-\d{8}-\d{6}\.md/u
    );
    expect(await b.folder.read(conflict.conflictCopyRelPath)).toBe("local");
    const write = vi.fn(async () => ({}));
    await hub.resolve(b, conflict, choice, write);
    if (choice === "use-local")
      expect(write).toHaveBeenCalledWith(
        "write_document",
        expect.objectContaining({ content: "local", baseRevision: "r2" })
      );
    else expect(write).not.toHaveBeenCalled();
    expect(await b.folder.read(conflict.conflictCopyRelPath)).toBeNull();
  }
);
it.each(["truth", "local", "revision", "discard"])(
  "requires a new conflict review when %s changes",
  async (side) => {
    const hub = new SharedAssetSyncHub();
    const conflicts: VirtualDirectoryConflict[] = [];
    const sub = subscriber("a", (c) => conflicts.push(c));
    await recordConflict(sub, "local");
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
it("allows keep-truth without redundant re-review when truth content or revision advances", async () => {
  const hub = new SharedAssetSyncHub();
  const conflicts: VirtualDirectoryConflict[] = [];
  const sub = subscriber("a", (c) => conflicts.push(c));
  sub.file.updatedAt = "2026-12-22T01:00:00.000Z";
  await sub.folder.write(sub.file.path, "local");
  await recordConflict(sub, "local");
  const conflict = conflicts[0]!;
  expect(conflict.targetIdentity).toBe("draft");
  expect(conflict.truthUpdatedAt).toBe("2026-12-22T01:00:00.000Z");
  expect(conflict.localUpdatedAt).toBeTruthy();
  sub.file.text = "newer truth after edit";
  sub.file.revision = "r99";
  const write = vi.fn();
  const updated = await hub.resolve(sub, conflict, "keep-truth", write);
  expect(updated).toBeUndefined();
  expect(write).not.toHaveBeenCalled();
  expect(await sub.folder.read(conflict.conflictCopyRelPath)).toBeNull();
});
