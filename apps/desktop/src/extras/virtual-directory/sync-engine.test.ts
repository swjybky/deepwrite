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
import { SyncEngine } from "./sync-engine";
import { projectBook } from "./book-projector";
import { SharedAssetSyncHub } from "./shared-asset-hub";
import { SettingsStore } from "./settings-store";
import {
  callScopedTool,
  virtualDirectoryTools
} from "../external-control/virtual-directory-scope";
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
      "write_document",
      "manage_document",
      "update_work_bindings",
      "create_bound_library",
      "bind_library",
      "create_bound_entry",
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
    for (const tool of ["list_libraries", "get_library", "read_entry"]) {
      expect(virtualDirectoryTools).toContain(tool);
      expect(
        await callScopedTool(tool, {}, bookId, trash, async (name) => ({
          name
        }))
      ).toEqual({ name: tool });
    }
    const dispatch = vi.fn();
    for (const tool of [
      "update_work_bindings",
      "write_entry",
      "manage_entry",
      "manage_library",
      "manage_agent_team",
      "manage_preset",
      "preset_test",
      "answer_agent_question"
    ]) {
      expect(virtualDirectoryTools).not.toContain(tool);
      await expect(
        callScopedTool(tool, { workId: bookId }, bookId, trash, dispatch)
      ).rejects.toMatchObject({ code: "external.invalid_input" });
    }
    await expect(
      callScopedTool(
        "open_in_app",
        { libraryId: "lib" },
        bookId,
        trash,
        dispatch
      )
    ).rejects.toMatchObject({ code: "external.invalid_input" });
    expect(dispatch).not.toHaveBeenCalled();
    for (const mutation of [
      {
        type: "create",
        stageId: "global-stage",
        title: "Stage",
        description: "Global"
      },
      {
        type: "update",
        stageId: "plot_design",
        title: "Rename",
        description: "Global"
      },
      { type: "move", stageId: "plot_design", direction: "up" },
      {
        type: "reorder",
        stageId: "plot_design",
        anchorId: "intro_design",
        position: "after"
      },
      { type: "delete", stageId: "global-stage" }
    ])
      await expect(
        call(
          "manage_catalog_structure",
          {
            baseProjectRevision: 0,
            domain: "plot",
            mutation,
            confirmDelete: true
          },
          bookId
        )
      ).rejects.toThrow("Gemini APP 书籍同步不能修改");
    const shared = await trash.save({
      kind: "entry",
      domain: "skill",
      libraryId: "lib",
      stageId: "stage",
      client: "test",
      title: "Skill",
      content: "original"
    });
    const item = {
      title: shared.title,
      deletedAt: shared.deletedAt,
      expiresAt: null
    };
    expect(
      await callScopedTool("list_trash", {}, bookId, trash, async () => ({
        items: [
          { ...item, kind: "entry", trashId: shared.id },
          { ...item, kind: "preset", trashId: "preset:test" }
        ]
      }))
    ).toEqual({ items: [] });
    for (const trashId of [shared.id, "preset:test"])
      await expect(
        callScopedTool(
          "restore_trash_item",
          { trashId },
          bookId,
          trash,
          dispatch
        )
      ).rejects.toMatchObject({ code: "external.invalid_input" });
    expect(dispatch).not.toHaveBeenCalled();
  } finally {
    await f.cleanup();
  }
});
it("starts, polls and stops writing runs only on the mapped work", async () => {
  const trash = createTrashStore({ directory: () => "." });
  const run = {
    runId: "run-1",
    workId: "book",
    status: "running",
    reply: "draft",
    changes: []
  };
  const dispatch = vi.fn(
    async (tool: string, _input: Record<string, unknown>) =>
      tool === "stop_agent_run" ? { ...run, status: "stopped" } : run
  );
  const invoke = (tool: string, args: Record<string, unknown>) =>
    callScopedTool(tool, args, "book", trash, dispatch);
  for (const tool of ["run_agent", "get_agent_run", "stop_agent_run"])
    expect(virtualDirectoryTools).toContain(tool);
  for (const target of [
    { libraryId: "lib" },
    { workId: "other" },
    { externalAgent: { provider: "antigravity" } }
  ])
    await expect(
      invoke("run_agent", { message: "Write", ...target })
    ).rejects.toMatchObject({ code: "external.invalid_input" });
  expect(dispatch).not.toHaveBeenCalled();
  await invoke("run_agent", { message: "Write", mode: "team" });
  expect(dispatch).toHaveBeenCalledWith("run_agent", {
    message: "Write",
    mode: "team",
    workId: "book"
  });
  const args = { runId: run.runId };
  expect(await invoke("get_agent_run", args)).toEqual(run);
  expect(await invoke("stop_agent_run", args)).toMatchObject({
    status: "stopped"
  });
  expect(dispatch).toHaveBeenLastCalledWith("stop_agent_run", args);
  for (const tool of ["get_agent_run", "stop_agent_run"]) {
    dispatch.mockClear().mockResolvedValueOnce({ ...run, workId: "other" });
    await expect(invoke(tool, args)).rejects.toMatchObject({
      code: "external.invalid_input"
    });
    expect(dispatch).toHaveBeenCalledExactlyOnceWith("get_agent_run", args);
  }
});
it("unmaps disabled stages, preserves unsynced copies and restores the book text on re-enable", async () => {
  const f = await fixture();
  const { bookId } = f.book;
  const documentId = "worldbuilding";
  const call = (tool: string, args: Record<string, unknown>) =>
    f.external.callVirtualDirectoryTool(tool, args, bookId);
  const engine = new SyncEngine(
    f.book,
    f.root,
    f.userDataPath,
    call,
    new SharedAssetSyncHub(),
    vi.fn(),
    vi.fn()
  );
  const sync = async (enabled: boolean) => {
    const { projectRevision } = (await f.store.indexSnapshot()).books.find(
      (b) => b.id === bookId
    )!;
    await f.store.mutatePlotStructure({
      bookId,
      baseProjectRevision: projectRevision ?? 0,
      mutation: { type: "setEnabled", stageId: documentId, enabled }
    });
    const files = await projectBook(f.book, f.call, false, false, f.root);
    expect(await engine.inspect(files, new Set())).toBe(false);
    await engine.apply(files);
    await engine.finish();
  };
  try {
    await engine.init();
    await f.store.saveDocument({ bookId, documentId, content: "original" });
    await sync(true);
    const path = engine.files.find((file) =>
      file.path.endsWith("__worldbuilding.md")
    )!.path;
    const plotPath = engine.files.find((file) =>
      file.path.endsWith("__plot_design.md")
    )!.path;
    expect(await engine.folder.read(path)).toBe("original");
    const { revision } = (await call("read_document", { documentId })) as {
      revision: string;
    };
    await engine.folder.write(path, "local");
    await sync(false);
    expect(await engine.folder.read(path)).toBeNull();
    expect(await engine.folder.read(plotPath)).not.toBeNull();
    const notice = JSON.parse(
      (await engine.folder.read(".deepwrite/notices.jsonl"))!
    ) as { copy: string };
    expect(await engine.folder.read(notice.copy)).toBe("local");
    for (const tool of ["read_document", "write_document", "manage_document"]) {
      await expect(
        call(tool, {
          documentId: " worldbuilding ",
          ...(tool === "write_document" && {
            content: "stale",
            baseRevision: revision
          }),
          ...(tool === "manage_document" && {
            action: "rename",
            title: "stale"
          })
        })
      ).rejects.toThrow("未启用");
    }
    expect(await call("search_text", { query: "original" })).toMatchObject({
      hits: []
    });
    expect(await call("get_work", {})).toMatchObject({
      documents: expect.not.arrayContaining([
        expect.objectContaining({ id: documentId })
      ])
    });
    await sync(true);
    expect(await engine.folder.read(path)).toBe("original");
    await sync(false);
    expect(await engine.folder.read(path)).toBeNull();
  } finally {
    engine.stop();
    await f.cleanup();
  }
}, 30000);
it("maps plot creations before replying and keeps shared stages disabled in other books", async () => {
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
  const run = (name: string, payload: Record<string, unknown>) =>
    service.run(
      createEnvelope("virtualDirectory." + name, payload, {
        id: "test"
      }) as VirtualDirectoryCommand
    );
  let request = 0;
  async function send(
    folder: BookFolder,
    tool: string,
    args: Record<string, unknown>
  ) {
    const name = "plot-" + ++request + ".json";
    await folder.write("tasks/inbox/" + name, JSON.stringify({ tool, args }));
    const text = await vi.waitFor(
      async () => {
        const response = await folder.read("tasks/outbox/" + name);
        if (!response) throw Error("Waiting for " + tool);
        return response;
      },
      // Windows CI can take over 7 s to flush one creation.
      { timeout: 20_000 }
    );
    const response = JSON.parse(text) as {
      result: { id: string };
      virtualPath: string;
      syncFlushed: boolean;
    };
    expect(response).toMatchObject({
      syncFlushed: true,
      virtualPath: expect.any(String)
    });
    return response;
  }
  try {
    const short = f.book.bookId;
    const script = (
      await f.store.createScriptBook(
        { title: "Screen", genre: "悬疑" },
        f.parent
      )
    ).resource.id;
    const long = (
      await f.long.create(f.parent, { title: "Novel", genre: "悬疑" })
    ).book.id;
    await run("setEnabled", { enabled: true });
    const mapped = (await run("addBooks", {
      bookIds: [short, script, long]
    })) as VirtualDirectoryOverview;
    expect(mapped.mappedBooks).toMatchObject([
      { status: "syncing", folderName: "Rain" },
      { status: "syncing", folderName: "Screen" },
      { status: "syncing", folderName: "Novel" }
    ]);
    const rain = new BookFolder(join(root, "Rain"));
    const screen = new BookFolder(join(root, "Screen"));
    for (const [bookId, folder, other, title] of [
      [short, rain, screen, "Clue"],
      [script, screen, rain, "Twist"]
    ] as const) {
      const { projectRevision } = (await f.call("get_catalog_structure", {
        workId: bookId
      })) as { projectRevision: number };
      const { virtualPath } = await send(folder, "manage_catalog_structure", {
        domain: "plot",
        baseProjectRevision: projectRevision,
        mutation: { type: "create", title, description: "Plan" }
      });
      expect(virtualPath).toContain("book/stages/");
      expect(await folder.read(virtualPath)).toBe("");
      expect(await folder.read("book/_meta.json")).toContain(virtualPath);
      expect(await other.read(virtualPath)).toBeNull();
      expect(await other.read("book/_meta.json")).not.toContain(title);
    }
    const novel = new BookFolder(join(root, "Novel"));
    expect(await novel.read("tasks/status.json")).toContain("online");
    const create = (kind: string, meta: Record<string, string>) =>
      send(novel, "create_long_item", { kind, meta, content: "Text " + kind });
    const volume = await create("volume", { title: "North" });
    expect(volume.virtualPath).toBe("book/plot/structure.json");
    expect(await novel.read(volume.virtualPath)).toContain("Text volume");
    const arc = await create("arc", {
      title: "Letter",
      volume_id: volume.result.id
    });
    expect(await novel.read(arc.virtualPath)).toContain("Text arc");
    const plot = await create("story_plot", {
      title: "Reveal",
      arc_id: arc.result.id
    });
    expect(plot.virtualPath).toContain("book/plot/story-plots/");
    expect(await novel.read(plot.virtualPath)).toBe("Text story_plot");
    expect(await novel.read(arc.virtualPath)).toContain(plot.result.id);
  } finally {
    await service.stop();
    await f.cleanup();
  }
}, 90_000);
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
    const context = JSON.parse(
      (await folder.read("tools/.book-context.json"))!
    );
    expect(context.tools).toEqual(virtualDirectoryTools);
    const guide = await folder.read("TOOLS.md");
    expect(guide).toContain("library create-entry");
    expect(guide).toContain("preset save");
    expect(guide).toContain("team add-preset");
    expect(guide).not.toContain("set-team");
    expect(guide).toContain("agent status RUN_ID");
    expect(guide).toContain("agent stop RUN_ID");
    for (const text of [
      await folder.read("AGENTS.md"),
      await folder.read("GEMINI.md"),
      await folder.read(".agents/skills/deepwrite-bridge/SKILL.md"),
      guide
    ]) {
      expect(text).toContain("explicitly requests");
      expect(text).toContain("read-only");
      expect(text).toContain("library bind");
      expect(text).toContain("DeepWrite client");
    }
    const python = spawnSync("python3", ["--version"]).status === 0;
    if (python) {
      // A Windows pipe uses the system code page unless the script picks one.
      const cli = {
        cwd: folder.path,
        env: { ...process.env, PYTHONIOENCODING: "cp1252" }
      };
      for (const argv of [
        ["bindings", "set-team", "team"],
        ["call", "manage_library", "--action", "delete"],
        ["call", "manage_entry", "--action", "delete"],
        ["bindings", "unbind-team", "team"],
        ["preset", "delete"],
        ["team", "create"],
        ["preset", "create"],
        ["team", "delete"],
        ["call", "update_work_bindings"]
      ]) {
        await expect(
          promisify(execFile)("python3", ["tools/dw.py", ...argv], cli)
        ).rejects.toMatchObject({
          code: 1,
          stderr: expect.stringMatching(/DeepWrite 客户端|unavailable/u)
        });
      }
      const output = await promisify(execFile)(
        "python3",
        ["tools/dw.py", "status"],
        cli
      );
      expect(JSON.parse(output.stdout)).toMatchObject({
        bookId,
        state: "online"
      });
      const structure = await promisify(execFile)(
        "python3",
        ["tools/dw.py", "call", "get_catalog_structure"],
        cli
      );
      expect(structure.stdout).toMatch(/\p{Script=Han}/u);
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

it("keeps shared copies read-only across two books and follows app binding changes", async () => {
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
    await second.remove(path);
    await run("syncBook", { bookId });
    expect(await first.read(path)).toBe("Before");
    expect(await second.read(path)).toBe("Before");
    expect(await f.external.trashCount()).toBe(0);
    const bindings = (await f.call("get_work_bindings", {
      workId: bookId
    })) as { revision: string };
    const args = {
      baseRevision: bindings.revision,
      linkedMaterialLibraryIds: [libraryId]
    };
    await first.write(
      "tasks/inbox/bind.json",
      JSON.stringify({ tool: "update_work_bindings", args })
    );
    await vi.waitFor(
      async () => {
        expect(await first.read("tasks/outbox/bind.json")).toContain(
          "external.invalid_input"
        );
      },
      { timeout: 7000 }
    );
    expect(await f.call("get_work_bindings", { workId: bookId })).toEqual(
      bindings
    );
    await first.write(path, "Pending at migration");
    await f.call("update_work_bindings", { workId: bookId, ...args });
    const migrated = await run("syncBook", { bookId });
    expect(migrated.mappedBooks[0]?.conflict).toBeNull();
    const notices = (await first.read(".deepwrite/notices.jsonl"))!
      .trim()
      .split("\n");
    const { copy } = JSON.parse(notices.at(-1)!) as { copy: string };
    expect(await first.read(copy)).toBe("Pending at migration");
    expect(await first.read(path)).toBeNull();
    const bound = path.replace("library/", "active/");
    expect(await first.read(bound)).toBe("Before");
    await first.write(bound, "Edited locally");
    await first.write("active/_bindings.json", "{}");
    await run("syncBook", { bookId });
    expect(await first.read(bound)).toBe("Before");
    expect(await first.read("active/_bindings.json")).toContain(libraryId);
    const entry = (await f.call("read_entry", { libraryId, entryId })) as {
      revision: string;
    };
    expect(entry).toMatchObject({ content: "Before" });
    await f.call("write_entry", {
      libraryId,
      entryId,
      content: "Revised",
      baseRevision: entry.revision
    });
    await run("syncBook", { bookId });
    expect(await second.read(path)).toBe("Revised");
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

it("discovers and reuses existing managed book folders on root switch and re-add", async () => {
  const f = await fixture();
  const rootA = join(f.root, "root-a");
  const rootB = join(f.root, "root-b");
  const service = new VirtualDirectoryService({
    external: f.external,
    ...f.limits,
    limits: async () => f.limits,
    defaultRootPath: rootA,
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
    const rainId = f.book.bookId;
    const windId = (
      await f.store.createShortBook({ title: "Wind", genre: "悬疑" }, f.parent)
    ).resource.id;
    await run("setEnabled", { enabled: true });
    await run("addBooks", { bookIds: [rainId] });
    await run("removeBook", { bookId: rainId });

    // Orphan folder for a deleted book + misc/system files + half-baked dir in rootA
    const orphan = new BookFolder(join(rootA, "DeletedBook"));
    await orphan.write(
      ".deepwrite/marker.json",
      JSON.stringify({ bookId: "deleted-book", bookType: "short" })
    );
    const halfBaked = new BookFolder(join(rootA, "HalfBaked"));
    await halfBaked.write(".deepwrite/notices.jsonl", "");
    await new BookFolder(rootA).write("notes.txt", "misc");
    await new BookFolder(rootA).write("desktop.ini", "[.ShellClassInfo]\r\n");

    // Switch to rootB and map Wind there
    await run("setRootPath", { rootPath: rootB });
    await run("addBooks", { bookIds: [windId] });

    // Switch back to rootA: Rain should be discovered and reused, DeletedBook ignored
    const switched = await run("setRootPath", { rootPath: rootA });
    expect(switched.mappedBooks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          bookId: rainId,
          folderName: "Rain",
          status: "syncing",
          error: undefined
        }),
        expect.objectContaining({
          bookId: windId,
          folderName: "Wind",
          status: "syncing",
          error: undefined
        })
      ])
    );
    expect(switched.mappedBooks.some((b) => b.bookId === "deleted-book")).toBe(
      false
    );

    // Remove Rain in rootA, then check Add Books suggests reusing "Rain" (not "Rain__...")
    const afterRemove = await run("removeBook", { bookId: rainId });
    expect(
      afterRemove.availableBooks.find((b) => b.bookId === rainId)
    ).toMatchObject({
      alreadyMapped: false,
      suggestedFolderName: "Rain"
    });
    const reAdded = await run("addBooks", { bookIds: [rainId] });
    expect(reAdded.mappedBooks.find((b) => b.bookId === rainId)).toMatchObject({
      folderName: "Rain",
      status: "syncing",
      error: undefined
    });
  } finally {
    await service.stop();
    await f.cleanup();
  }
}, 30000);

it("does not reject the whole library on restart when root has misc files, system files or half-baked folders", async () => {
  const f = await fixture();
  const root = join(f.root, "mount");
  const makeService = () =>
    new VirtualDirectoryService({
      external: f.external,
      ...f.limits,
      limits: async () => f.limits,
      defaultRootPath: root,
      activeRun: () => false,
      presetsEnabled: () => false,
      publish: vi.fn(),
      appVersion: "test"
    });
  const invoke = (
    svc: VirtualDirectoryService,
    name: string,
    payload: Record<string, unknown> = {}
  ) =>
    svc.run(
      createEnvelope("virtualDirectory." + name, payload, {
        id: "test"
      }) as VirtualDirectoryCommand
    ) as Promise<VirtualDirectoryOverview>;
  let service = makeService();
  try {
    const rainId = f.book.bookId;
    const windId = (
      await f.store.createShortBook({ title: "Wind", genre: "悬疑" }, f.parent)
    ).resource.id;
    await invoke(service, "setEnabled", { enabled: true });
    await invoke(service, "addBooks", { bookIds: [rainId, windId] });
    await service.stop();

    // Pollute root with stray files, Windows metadata, an orphan half-baked dir,
    // strip Wind's marker.json, and simulate a third mapped book with an unmarked
    // empty scaffold (no marker.json and no sync-state.json)
    const mistId = (
      await f.store.createShortBook({ title: "Mist", genre: "悬疑" }, f.parent)
    ).resource.id;
    const settingsStore = new SettingsStore(f.limits.configurationPath);
    const saved = await settingsStore.load();
    await settingsStore.save({
      ...saved,
      mappedBooks: [
        ...saved.mappedBooks,
        {
          bookId: mistId,
          bookType: "short",
          folderName: "Mist",
          enabled: true,
          createdAt: new Date().toISOString(),
          lastSyncedAt: null
        }
      ]
    });
    const rootFolder = new BookFolder(root);
    await rootFolder.write("notes.txt", "user file");
    await rootFolder.write("desktop.ini", "[.ShellClassInfo]\r\n");
    await rootFolder.write("StrayHalfBaked/.deepwrite/notices.jsonl", "");
    await rootFolder.remove("Wind/.deepwrite/marker.json");
    await rootFolder.mkdir("Mist/book");
    await rootFolder.mkdir("Mist/tasks/inbox");
    await rootFolder.write("Mist/.deepwrite/notices.jsonl", "");

    // Simulate app restart with a brand new service instance
    service = makeService();
    await service.start();
    const overview = await invoke(service, "overview");
    expect(overview.mappedBooks).toHaveLength(3);
    for (const book of overview.mappedBooks) {
      expect(book.status).toBe("syncing");
      expect(book.error).toBeUndefined();
    }
    expect(await rootFolder.read("Wind/.deepwrite/marker.json")).toContain(
      windId
    );
    expect(await rootFolder.read("Mist/.deepwrite/marker.json")).toContain(
      mistId
    );
  } finally {
    await service.stop();
    await f.cleanup();
  }
}, 30000);

it("batches rapid multi-file watcher events into a single debounced change callback", async () => {
  const f = await fixture();
  const folder = new BookFolder(join(f.root, "batch"));
  const changed = vi.fn();
  const watcher = new BookContentWatcher(folder, changed, {
    debounceMs: 60,
    maxWaitMs: 220
  });
  try {
    const paths = ["book/draft/01.md", "book/draft/02.md", "book/draft/03.md"];
    // Written before watching, and timed by a fake clock: a slow disk must not
    // stretch the gaps between events past the debounce window.
    for (const p of paths) await folder.write(p, "batch-edit-" + p);
    await watcher.update(paths);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    for (const p of paths) {
      watcher.schedule(p);
      await vi.advanceTimersByTimeAsync(15);
    }
    expect(changed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60);
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(220);
    expect(changed).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
    watcher.stop();
    await f.cleanup();
  }
}, 15000);

it("preserves single-sided local writes arriving between inspect and apply without false conflicts", async () => {
  const f = await fixture();
  const { bookId } = f.book;
  const call = (tool: string, args: Record<string, unknown>) =>
    f.external.callVirtualDirectoryTool(tool, args, bookId, "fs");
  const changed = vi.fn();
  const engine = new SyncEngine(
    f.book,
    f.root,
    f.userDataPath,
    call,
    new SharedAssetSyncHub(),
    changed,
    vi.fn()
  );
  const project = () => projectBook(f.book, f.call, false, false, f.root);
  try {
    await engine.init();
    const initialFiles = await project();
    await engine.apply(initialFiles);
    await engine.finish();
    const draft = engine.files.find(
      (item) => item.target?.kind === "document" && item.path.includes("01-")
    )!;
    expect(draft).toBeTruthy();

    // Case A: external edit arrives after inspect() while truth is unchanged.
    const beforeFiles = await project();
    expect(await engine.inspect(beforeFiles, new Set())).toBe(false);
    await engine.folder.write(draft.path, "External draft during sync gap");
    await engine.apply(beforeFiles);
    await engine.finish();
    expect(engine.state.conflicts).toHaveLength(0);
    expect(await engine.folder.read(draft.path)).toBe(
      "External draft during sync gap"
    );
    expect(changed).toHaveBeenCalled();

    // Follow-up sync writes the preserved local draft back cleanly.
    const nextFiles = await project();
    expect(await engine.inspect(nextFiles, new Set())).toBe(true);
    const afterV1 = await project();
    // Case B: a second external write arrives right after writeBack before apply().
    await engine.folder.write(draft.path, "Second rapid external edit");
    await engine.apply(afterV1);
    await engine.finish();
    expect(engine.state.conflicts).toHaveLength(0);
    expect(await engine.folder.read(draft.path)).toBe(
      "Second rapid external edit"
    );

    // Next cycle commits the second rapid edit to the app truth.
    const finalInspect = await project();
    expect(await engine.inspect(finalInspect, new Set())).toBe(true);
    const finalApply = await project();
    await engine.apply(finalApply);
    await engine.finish();
    expect(engine.state.conflicts).toHaveLength(0);
    const docId =
      draft.target?.kind === "document" ? draft.target.documentId : "";
    expect(
      await f.call("read_document", { workId: bookId, documentId: docId })
    ).toMatchObject({ content: "Second rapid external edit" });
  } finally {
    engine.stop();
    await f.cleanup();
  }
}, 30000);

it("tracks conflicts across renames, auto-resolves identical/stale alerts, and supports batch resolution", async () => {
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
    await run("setEnabled", { enabled: true });
    await run("addBooks", { bookIds: [bookId] });
    const folder = new BookFolder(join(root, "Rain"));
    const catalog = JSON.parse(
      (await folder.read(".deepwrite/catalog.json"))!
    ) as { path: string; documentId?: string }[];
    const draftA = catalog.find(
      (c) => c.documentId === "draft-section:intro:body"
    )!;
    const draftB = catalog.find(
      (c) => c.documentId === "draft-section:section-1:body"
    )!;

    // Pause, create two genuine concurrent edits, then re-enable.
    await run("setBookEnabled", { bookId, enabled: false });
    const readA = (await f.call("read_document", {
      workId: bookId,
      documentId: draftA.documentId
    })) as { revision: string };
    const readB = (await f.call("read_document", {
      workId: bookId,
      documentId: draftB.documentId
    })) as { revision: string };
    await f.call("write_document", {
      workId: bookId,
      documentId: draftA.documentId,
      baseRevision: readA.revision,
      content: "App truth A"
    });
    await f.call("write_document", {
      workId: bookId,
      documentId: draftB.documentId,
      baseRevision: readB.revision,
      content: "App truth B"
    });
    await folder.write(draftA.path, "Local draft A");
    await folder.write(draftB.path, "Local draft B");

    const conflicted = await run("setBookEnabled", { bookId, enabled: true });
    const bookOverview = conflicted.mappedBooks.find(
      (b) => b.bookId === bookId
    )!;
    expect(bookOverview.conflicts).toHaveLength(2);
    expect(bookOverview.conflicts[0]?.targetIdentity).toBe(draftA.documentId);
    expect(bookOverview.conflicts[0]?.localUpdatedAt).toBeTruthy();
    expect(bookOverview.conflicts[0]?.truthUpdatedAt).toBeTruthy();

    // Rename draft A in app and sync: conflict path should follow the rename and stay resolvable.
    await f.call("manage_document", {
      workId: bookId,
      action: "rename",
      documentId: draftA.documentId,
      title: "序幕重命名"
    });
    const afterRename = await run("syncBook", { bookId });
    const renamedConflict = afterRename.mappedBooks
      .find((b) => b.bookId === bookId)!
      .conflicts.find((c) => c.targetIdentity === draftA.documentId)!;
    expect(renamedConflict.relPath).toContain("序幕重命名");

    // Resolve renamed conflict with use-local: should succeed on renamed path without error or redundant re-review.
    const afterUseLocal = await run("resolveConflict", {
      bookId,
      conflictId: renamedConflict.id,
      resolution: "use-local"
    });
    expect(
      afterUseLocal.mappedBooks.find((b) => b.bookId === bookId)!.conflicts
    ).toHaveLength(1);
    expect(
      await f.call("read_document", {
        workId: bookId,
        documentId: draftA.documentId
      })
    ).toMatchObject({ content: "Local draft A" });

    // Make draft B truth match the local conflict copy (with CRLF) and sync: should auto-resolve!
    const readB2 = (await f.call("read_document", {
      workId: bookId,
      documentId: draftB.documentId
    })) as { revision: string };
    await f.call("write_document", {
      workId: bookId,
      documentId: draftB.documentId,
      baseRevision: readB2.revision,
      content: "Local draft B"
    });
    const remainingConflict = afterUseLocal.mappedBooks.find(
      (b) => b.bookId === bookId
    )!.conflicts[0]!;
    const afterAutoResolve = await run("syncBook", { bookId });
    const cleanBook = afterAutoResolve.mappedBooks.find(
      (b) => b.bookId === bookId
    )!;
    expect(cleanBook.conflicts).toHaveLength(0);
    expect(cleanBook.status).toBe("syncing");
    expect(await folder.read(remainingConflict.conflictCopyRelPath)).toBeNull();

    // Now test batch resolveConflicts (keep-truth) on 2 conflicts at once.
    await run("setBookEnabled", { bookId, enabled: false });
    const readA3 = (await f.call("read_document", {
      workId: bookId,
      documentId: draftA.documentId
    })) as { revision: string };
    const readB3 = (await f.call("read_document", {
      workId: bookId,
      documentId: draftB.documentId
    })) as { revision: string };
    await f.call("write_document", {
      workId: bookId,
      documentId: draftA.documentId,
      baseRevision: readA3.revision,
      content: "Final truth A"
    });
    await f.call("write_document", {
      workId: bookId,
      documentId: draftB.documentId,
      baseRevision: readB3.revision,
      content: "Final truth B"
    });
    await folder.write(renamedConflict.relPath, "Stale local A");
    await folder.write(draftB.path, "Stale local B");
    const batchBefore = await run("setBookEnabled", { bookId, enabled: true });
    expect(
      batchBefore.mappedBooks.find((b) => b.bookId === bookId)!.conflicts
    ).toHaveLength(2);
    const batchAfter = await run("resolveConflicts", {
      bookId,
      resolution: "keep-truth"
    });
    const batchBook = batchAfter.mappedBooks.find((b) => b.bookId === bookId)!;
    expect(batchBook.conflicts).toHaveLength(0);
    expect(batchBook.status).toBe("syncing");
    expect(
      await f.call("read_document", {
        workId: bookId,
        documentId: draftA.documentId
      })
    ).toMatchObject({ content: "Final truth A" });
    expect(
      await f.call("read_document", {
        workId: bookId,
        documentId: draftB.documentId
      })
    ).toMatchObject({ content: "Final truth B" });
  } finally {
    await service.stop();
    await f.cleanup();
  }
}, 30000);
