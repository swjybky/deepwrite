import { join } from "node:path";
import { spawnSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import { it, expect, vi } from "vitest";
import {
  createEnvelope,
  type VirtualDirectoryCommand,
  type VirtualDirectoryOverview
} from "@deepwrite/contracts";
import { fixture } from "./test-support";
import { BookFolder } from "./path-guard";
import { BookContentWatcher, ignored } from "./watcher";
import { sha } from "./projection";
import { VirtualDirectoryService } from "./service";
import { SettingsStore } from "./settings-store";
import { callScopedTool } from "../external-control/virtual-directory-scope";
import { createTrashStore } from "../external-control/trash-store";
it("filters generated paths, short-lived echoes and normalized hashes without losing rapid edits", () => {
  for (const path of [
    "tasks/inbox/id.json",
    "conflicts/a",
    "tools/dw",
    ".deepwrite/marker.json",
    "book/.dw-tmp-a",
    "book/Thumbs.db",
    ".DS_Store",
    "a.swp",
    "~$a"
  ])
    expect(ignored(path)).toBe(true);
  const watcher = new BookContentWatcher(new BookFolder("."), vi.fn());
  watcher.mark("a", "new");
  expect(watcher.echo("a", "new", "old")).toBe(true);
  expect(watcher.echo("a", "newer", "old")).toBe(false);
  expect(watcher.echo("b", "hi\r\n", sha("hi\n"))).toBe(true);
  watcher.echoSuppressMap.get("a")!.until = 0;
  expect(watcher.echo("a", "new", "old")).toBe(false);
});
it("scopes work, agent and shared tools independently of the server toggle", async () => {
  const f = await fixture();
  try {
    const { bookId } = f.book;
    await f.store.createShortBook({ title: "Other", genre: "悬疑" }, f.parent);
    const call = f.external.callVirtualDirectoryTool;
    expect(await call("list_works", {}, bookId)).toMatchObject({
      works: [{ id: bookId }]
    });
    for (const tool of ["restart_app", "manage_work", "unknown"])
      await expect(call(tool, {}, bookId)).rejects.toMatchObject({
        code: "external.invalid_input"
      });
    for (const tool of [
      "get_work",
      "read_document",
      "update_work_bindings",
      "run_agent",
      "open_in_app",
      "restore_trash_item"
    ])
      await expect(
        call(tool, { workId: "other" }, bookId)
      ).rejects.toMatchObject({ code: "external.invalid_input" });
    await expect(
      call("read_entry", { libraryId: bookId, entryId: "x" }, bookId)
    ).rejects.toThrow();
    const trash = createTrashStore({ directory: () => f.root });
    for (const tool of [
      "list_libraries",
      "get_library",
      "read_entry",
      "write_entry",
      "manage_entry",
      "manage_library",
      "list_agent_teams",
      "save_agent_team",
      "manage_agent_team",
      "manage_team_preset_member",
      "list_presets",
      "save_preset",
      "manage_preset",
      "preset_test"
    ]) {
      expect(
        await callScopedTool(tool, {}, bookId, trash, async (name) => ({
          name
        }))
      ).toEqual({ name: tool });
    }
  } finally {
    await f.cleanup();
  }
});
it("starts off, queues real scoped edits and retains the folder and unmanaged files on pause, disable, remove and shutdown", async () => {
  const f = await fixture();
  const root = join(f.root, "mount");
  const { bookId } = f.book;
  const folder = new BookFolder(join(root, "Rain"));
  const service = new VirtualDirectoryService({
    external: f.external,
    ...f.limits,
    limits: async () => f.limits,
    defaultRootPath: root,
    activeRun: () => false,
    presetsEnabled: () => false,
    publish: vi.fn(),
    appVersion: "test"
  });
  const run = (name: string, payload: Record<string, unknown> = {}) =>
    service.run(
      createEnvelope("virtualDirectory." + name, payload, {
        id: "test"
      }) as VirtualDirectoryCommand
    ) as Promise<VirtualDirectoryOverview>;
  const status = async () =>
    JSON.parse((await folder.read("tasks/status.json"))!) as { state: string };
  try {
    await service.start();
    expect((await run("overview")).enabled).toBe(false);
    expect(
      (await new SettingsStore(f.limits.configurationPath).load())
        .includeGlobalLibrary
    ).toBe(true);
    expect(
      (await run("setEnabled", { enabled: true })).mappedBooks
    ).toHaveLength(0);
    const result = await run("addBooks", { bookIds: [bookId] });
    expect(result.mappedBooks[0]?.error).toBeUndefined();
    expect((await status()).state).toBe("online");
    const python = spawnSync("python3", ["--version"]).status === 0;
    if (python) {
      const output = await promisify(execFile)(
        "python3",
        ["tools/dw.py", "status"],
        { cwd: folder.path }
      );
      expect(JSON.parse(output.stdout)).toMatchObject({
        bookId,
        state: "online"
      });
    }
    for (const path of ["report.docx", "notes.xlsx", "analyze.py"])
      await folder.write(path, "mine");
    const other = (
      await f.store.createShortBook(
        { title: "Unavailable", genre: "悬疑" },
        f.parent
      )
    ).resource.id;
    let failedBook = other;
    const original = f.external.call.bind(f.external);
    const unavailable = vi
      .spyOn(f.external, "call")
      .mockImplementation(async (name, args, client) => {
        if (name === "get_work" && args.workId === failedBook)
          throw Error("Unavailable");
        return original(name, args, client);
      });
    const multiple = await run("addBooks", { bookIds: [other] });
    expect(multiple.mappedBooks[1]?.error).toContain("Unavailable");
    await folder.write(
      "tasks/inbox/request.json",
      JSON.stringify({
        id: "request",
        tool: "manage_document",
        args: { action: "create", title: "New page" }
      })
    );
    await vi.waitFor(
      async () => {
        expect(await folder.read("tasks/outbox/request.json")).toContain(
          '"syncFlushed": true'
        );
      },
      { timeout: 7000 }
    );
    failedBook = bookId;
    await folder.write(
      "tasks/inbox/committed.json",
      JSON.stringify({
        tool: "manage_document",
        args: { action: "create", title: "Committed page" }
      })
    );
    await vi.waitFor(
      async () => {
        const response = await folder.read("tasks/outbox/committed.json");
        expect(JSON.parse(response ?? "null")).toMatchObject({
          syncFlushed: false,
          result: { id: expect.any(String), title: "Committed page" }
        });
      },
      { timeout: 7000 }
    );
    unavailable.mockRestore();
    await run("syncBook", { bookId: other });
    await run("removeBook", { bookId: other });
    expect(await folder.read(".deepwrite/catalog.json")).toContain("New page");
    await folder.write("book/CONTEXT.md", "Updated");
    await vi.waitFor(
      async () =>
        expect(
          await f.call("get_work_context", { workId: bookId })
        ).toMatchObject({ content: "Updated" }),
      { timeout: 7000 }
    );
    for (const [name, payload] of [
      ["setBookEnabled", { bookId, enabled: false }],
      ["setEnabled", { enabled: false }],
      ["removeBook", { bookId }]
    ] as const) {
      await run(name, payload);
      expect((await status()).state).toBe("offline");
      if (python)
        expect(
          spawnSync("python3", ["tools/dw.py", "trash", "restore", "id"], {
            cwd: folder.path,
            encoding: "utf8"
          }).stderr
        ).toContain("bridge.app_offline");
      if (name === "setBookEnabled") await run(name, { bookId, enabled: true });
      if (name === "setEnabled") await run(name, { enabled: true });
      for (const path of ["report.docx", "notes.xlsx", "analyze.py"])
        expect(await folder.read(path)).toBe("mine");
    }
  } finally {
    await service.stop();
    await f.cleanup();
  }
}, 30000);

it("flushes a real two-book fan-out, resolves divergent disk copies, migrates bindings and prunes only managed paths", async () => {
  const f = await fixture();
  const root = join(f.root, "mount");
  const service = new VirtualDirectoryService({
    external: f.external,
    ...f.limits,
    limits: async () => f.limits,
    defaultRootPath: root,
    activeRun: () => false,
    presetsEnabled: () => false,
    publish: vi.fn(),
    appVersion: "test"
  });
  const run = (name: string, payload: Record<string, unknown> = {}) =>
    service.run(
      createEnvelope("virtualDirectory." + name, payload, {
        id: "test"
      }) as VirtualDirectoryCommand
    ) as Promise<VirtualDirectoryOverview>;
  try {
    const { bookId } = f.book;
    const other = (
      await f.store.createShortBook({ title: "Wind", genre: "悬疑" }, f.parent)
    ).resource.id;
    const libraryId = (
      await f.store.createLibrary({
        domain: "material",
        name: "Places",
        materialKind: "character",
        parentDirectory: f.parent
      })
    ).resource.id;
    const entryId = (
      await f.store.createLibraryEntry({
        domain: "material",
        libraryId,
        title: "City",
        content: "Before"
      })
    ).id;
    await run("setEnabled", { enabled: true });
    const added = await run("addBooks", { bookIds: [bookId, other] });
    expect(added.mappedBooks.map((b) => b.status)).toEqual([
      "syncing",
      "syncing"
    ]);
    const first = new BookFolder(join(root, "Rain")),
      second = new BookFolder(join(root, "Wind"));
    const catalog = JSON.parse(
      (await first.read(".deepwrite/catalog.json"))!
    ) as { assetKey?: string; path: string }[];
    const path = catalog.find(
      (c) => c.assetKey === "material:" + libraryId + ":" + entryId
    )!.path;
    expect(path).toMatch(/^library\//u);
    await first.write(path, "First");
    await second.write(path, "Second");
    const sync = await run("syncBook", { bookId });
    expect(await second.read(path)).toBe("First");
    const conflict = sync.mappedBooks[1]!.conflict!;
    expect(await second.read(conflict.conflictCopyRelPath)).toBe("Second");
    await second.write(conflict.conflictCopyRelPath, "Revised");
    const refreshed = await run("resolveConflict", {
      bookId: other,
      conflictId: conflict.id,
      resolution: "use-local"
    });
    const replacement = refreshed.mappedBooks[1]!.conflict!;
    expect(replacement.id).not.toBe(conflict.id);
    expect(replacement.localText).toBe("Revised");
    expect(await first.read(path)).toBe("First");
    await run("resolveConflict", {
      bookId: other,
      conflictId: replacement.id,
      resolution: "use-local"
    });
    expect(await first.read(path)).toBe("Revised");
    expect(await second.read(path)).toBe("Revised");
    expect(await f.call("read_entry", { libraryId, entryId })).toMatchObject({
      content: "Revised"
    });
    const { revision } = (await f.call("get_work_bindings", {
      workId: bookId
    })) as { revision: string };
    await f.external.callVirtualDirectoryTool(
      "update_work_bindings",
      { baseRevision: revision, linkedMaterialLibraryIds: [libraryId] },
      bookId
    );
    await run("syncBook", { bookId });
    expect(await first.read(path)).toBeNull();
    const bound = path.replace("library/", "active/");
    expect(await first.read(bound)).toBe("Revised");
    await second.write("library/my-notes.xlsx", "private");
    await run("setIncludeGlobalLibrary", { enabled: false });
    expect(await first.read(bound)).toBe("Revised");
    expect(await second.read(path)).toBeNull();
    expect(await second.read("library/my-notes.xlsx")).toBe("private");
    await service.stop();
    expect(JSON.parse((await first.read("tasks/status.json"))!)).toMatchObject({
      state: "offline"
    });
    expect(JSON.parse((await second.read("tasks/status.json"))!)).toMatchObject(
      { state: "offline" }
    );
  } finally {
    await service.stop();
    await f.cleanup();
  }
}, 30000);
