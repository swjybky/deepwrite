import { it, expect, vi } from "vitest";
import { readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { classifyDeletion, DeletionGuard } from "./deletion-guard";
import { fixture } from "./test-support";
import { SyncEngine } from "./sync-engine";
import { SharedAssetSyncHub } from "./shared-asset-hub";
import { createTrashStore, trashExpiry } from "../external-control/trash-store";

it.each([
  "",
  "book/",
  "book/CONTEXT.md",
  "book/_meta.json",
  "book/01-选题__topic.md",
  "book/02-大纲__outline.md",
  "book/03-正文__body.md",
  "book/foundation/thesis-overview.md",
  "book/foundation/terminology.md",
  "book/framework/a.md",
  "book/plot/book-line.md",
  "book/characters/overview.md",
  "book/ledger/a.json",
  "book/volumes/01-title/",
  "library/skills/[只读] test/01.md",
  "AGENTS.md",
  "tasks/status.json",
  "tools/dw.py",
  ".deepwrite/marker.json",
  "active/_bindings.json",
  "active/materials/entry.md",
  "library/skills/entry.md",
  ".agents/skills/custom/SKILL.md",
  "library/_catalog.json"
])("protects %s", (p) => {
  expect(classifyDeletion(p)).toBe("hard-protected");
});
it("holds the entire window and cancels a reappearing deletion", () => {
  const guard = new DeletionGuard();
  expect(guard.inspect(["a", "b"], 0).ready).toEqual([]);
  expect(guard.inspect(["b"], 2999).ready).toEqual([]);
  expect(guard.inspect(["b"], 3001).ready).toEqual(["b"]);
  expect(classifyDeletion("book/draft/01.md")).toBe("deletable");
  expect(classifyDeletion("notes.xlsx", false)).toBe("unmanaged");
});
it("intercepts and heals all six files including earlier observations", async () => {
  const f = await fixture();
  const call = vi.fn();
  const engine = new SyncEngine(
    f.book,
    f.root,
    f.userDataPath,
    call,
    new SharedAssetSyncHub(),
    vi.fn(),
    vi.fn()
  );
  try {
    await engine.init();
    const files = Array.from({ length: 6 }, (_, i) => ({
      path: "book/draft/" + i + ".md",
      text: "manuscript",
      target: { kind: "document" as const, documentId: String(i) },
      revision: "a",
      deletable: true
    }));
    const marker = { path: ".deepwrite/marker.json", text: "{}" };
    const context = { path: "book/CONTEXT.md", text: "context" };
    await engine.apply([...files, marker, context]);
    await engine.finish();
    for (const file of files.slice(0, 5)) await engine.folder.remove(file.path);
    await engine.inspect(files, new Set());
    expect(engine.state.alert).toBeNull();
    await engine.folder.remove(files[5]!.path);
    await engine.folder.remove(context.path);
    await engine.inspect([...files, context], new Set());
    expect(engine.state.alert?.deletedCount).toBe(6);
    for (const file of [...files, context])
      expect(await engine.folder.read(file.path)).toBe(file.text);
    expect(call).not.toHaveBeenCalled();
    expect(await engine.folder.read(".deepwrite/notices.jsonl")).toContain(
      "Protected"
    );
  } finally {
    engine.stop();
    await f.cleanup();
  }
});
it("routes an ordinary section through the shared audited 30 day trash and restores it", async () => {
  const f = await fixture();
  try {
    const { bookId } = f.book;
    const section = await f.store.createDraftSection({ bookId, title: "Poem" });
    await f.store.saveDocument({
      bookId,
      documentId: section.body.id,
      content: "draft"
    });
    const call = f.external.callVirtualDirectoryTool;
    const result = (await call(
      "manage_document",
      { action: "delete", documentId: section.body.id },
      bookId,
      "fs"
    )) as { trashId: string };
    const trash = createTrashStore({
      directory: () => join(f.userDataPath, "external-trash")
    });
    const record = (await trash.get(result.trashId))!;
    expect(record).toMatchObject({ bookId, kind: "section", body: "draft" });
    expect(
      Date.parse(trashExpiry(record)!) - Date.parse(record.deletedAt)
    ).toBe(30 * 86400000);
    expect(
      await readFile(
        join(f.userDataPath, "logs/external-control.jsonl"),
        "utf8"
      )
    ).toContain("virtual-directory:fs");
    await expect(
      call("restore_trash_item", result, "other")
    ).rejects.toMatchObject({ code: "external.invalid_input" });
    await call("restore_trash_item", { trashId: result.trashId }, bookId);
    expect(await f.external.trashCount()).toBe(0);
  } finally {
    await f.cleanup();
  }
});

it("waits through the safety window before moving a deleted mapped file to trash", async () => {
  const f = await fixture();
  const { bookId } = f.book;
  const engine = new SyncEngine(
    f.book,
    f.root,
    f.userDataPath,
    (tool, args) =>
      f.external.callVirtualDirectoryTool(tool, args, bookId, "fs"),
    new SharedAssetSyncHub(),
    vi.fn(),
    vi.fn()
  );
  try {
    const section = await f.store.createDraftSection({
      bookId,
      title: "Scene"
    });
    const file = {
      path: "book/draft/01.md",
      text: "",
      revision: "1",
      target: { kind: "document" as const, documentId: section.body.id },
      deletable: true
    };
    const marker = { path: ".deepwrite/marker.json", text: "{}" };
    await engine.init();
    await engine.apply([file, marker]);
    await engine.finish();
    await engine.folder.remove(file.path);
    expect(await engine.inspect([file], new Set())).toBe(false);
    expect(await f.external.trashCount()).toBe(0);
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 3001);
    try {
      expect(await engine.inspect([file], new Set())).toBe(true);
    } finally {
      clock.mockRestore();
    }
    expect(await f.external.trashCount()).toBe(1);
    const notice = JSON.parse(
      (await engine.folder.read(".deepwrite/notices.jsonl"))!
    ) as { trashId: string };
    expect(notice.trashId).toBeTruthy();
    await f.external.callVirtualDirectoryTool(
      "restore_trash_item",
      { trashId: notice.trashId },
      bookId
    );
    expect(await f.external.trashCount()).toBe(0);
  } finally {
    engine.stop();
    await f.cleanup();
  }
});

it.each(["missing directory", "case-only rename"])(
  "keeps all drafts after a %s",
  async (scenario) => {
    const f = await fixture();
    const call = vi.fn();
    const engine = new SyncEngine(
      f.book,
      f.root,
      f.userDataPath,
      call,
      new SharedAssetSyncHub(),
      vi.fn(),
      vi.fn()
    );
    try {
      await engine.init();
      const drafts = ["Scene", "Other"].map((name, i) => ({
        path: "book/draft/" + name + ".md",
        text: "draft" + i,
        revision: "r1",
        target: { kind: "document" as const, documentId: name },
        deletable: true
      }));
      const files = [...drafts, { path: ".deepwrite/marker.json", text: "{}" }];
      await engine.apply(files);
      await engine.finish();
      if (scenario === "missing directory") {
        await rename(
          await engine.folder.checked("book/draft"),
          await engine.folder.checked("moved")
        );
        await engine.inspect(files, new Set());
      } else {
        drafts[0]!.path = "book/draft/scene.md";
      }
      await engine.apply(files);
      await engine.finish();
      for (const draft of drafts)
        expect(await engine.folder.read(draft.path)).toBe(draft.text);
      expect(call).not.toHaveBeenCalled();
    } finally {
      engine.stop();
      await f.cleanup();
    }
  }
);
