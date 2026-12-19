import { expect, it, vi } from "vitest";
import { join } from "node:path";
import {
  createEnvelope,
  type VirtualDirectoryCommand
} from "@deepwrite/contracts";
import { ExternalWorkBindingsSchema } from "@deepwrite/contracts/external-control";
import { BookFolder } from "./path-guard";
import { VirtualDirectoryService } from "./service";
import { fixture } from "./test-support";

it("changes only one book binding and checks live membership for each entry", async () => {
  const f = await fixture();
  try {
    const { bookId } = f.book;
    const other = (
      await f.long.create(f.parent, { title: "Novel", genre: "悬疑" })
    ).book.id;
    const call = f.external.callVirtualDirectoryTool;
    const bindings = async (id: string) =>
      ExternalWorkBindingsSchema.parse(await call("get_work_bindings", {}, id));
    const before = await bindings(other);
    const { libraryId } = (await call(
      "create_bound_library",
      { domain: "material", title: "Places" },
      bookId
    )) as { libraryId: string };
    expect((await bindings(bookId)).linkedMaterialLibraryIds).toEqual([
      libraryId
    ]);
    expect(await bindings(other)).toEqual(before);
    const entry = { libraryId, title: "Harbour", content: "North" };
    await expect(call("create_bound_entry", entry, other)).rejects.toThrow(
      "已绑定"
    );
    await expect(
      call("bind_library", { domain: "skill", libraryId }, other)
    ).rejects.toThrow("类型不匹配");
    await call("bind_library", { libraryId }, other);
    await call("bind_library", { libraryId }, other);
    expect(await bindings(other)).toMatchObject({
      linkedMaterialLibraryIds: [libraryId],
      teamIds: before.teamIds
    });
    await expect(
      call("create_bound_entry", entry, other)
    ).resolves.toMatchObject({ entryId: expect.any(String) });
    for (const extra of [
      { action: "delete" },
      { targetLibraryId: "other" },
      { entryId: "other" },
      { managementScope: { bookId: other } }
    ])
      await expect(
        call("create_bound_entry", { ...entry, ...extra }, bookId)
      ).rejects.toMatchObject({ code: "external.invalid_input" });
    await expect(
      call("bind_library", { libraryId, teamIds: ["team"] }, bookId)
    ).rejects.toMatchObject({ code: "external.invalid_input" });
    for (const domain of ["team", "preset"])
      await expect(
        call("create_bound_library", { domain, title: "No" }, bookId)
      ).rejects.toMatchObject({ code: "external.invalid_input" });
    for (const name of ["manage_agent_team", "manage_preset"])
      await expect(call(name, { action: "create" }, bookId)).rejects.toThrow(
        "DeepWrite 客户端"
      );
    await expect(
      call("unbind_library", { libraryId, domain: "skill" }, bookId)
    ).rejects.toThrow("类型不匹配");
    for (let i = 0; i < 2; i++)
      await expect(
        call("unbind_library", { libraryId }, bookId)
      ).resolves.toMatchObject({ bound: false });
    expect((await bindings(bookId)).linkedMaterialLibraryIds).toEqual([]);
    expect((await bindings(other)).linkedMaterialLibraryIds).toEqual([
      libraryId
    ]);
    await expect(call("create_bound_entry", entry, bookId)).rejects.toThrow(
      "已绑定"
    );
    expect(await call("get_library", { libraryId }, bookId)).toMatchObject({
      entryCount: 1
    });
    await expect(
      f.call("bind_library", { workId: bookId, libraryId })
    ).rejects.toMatchObject({ code: "external.invalid_input" });
  } finally {
    await f.cleanup();
  }
}, 30000);

it("edits and moves bound resources without allowing implicit deletion or unbound targets", async () => {
  const f = await fixture();
  try {
    const call = (name: string, args: Record<string, unknown>) =>
      f.external.callVirtualDirectoryTool(name, args, f.book.bookId);
    const { libraryId } = (await call("create_bound_library", {
      domain: "material",
      title: "Routes"
    })) as { libraryId: string };
    const { libraryId: targetLibraryId } = (await call(
      "duplicate_bound_library",
      { libraryId }
    )) as { libraryId: string };
    expect(targetLibraryId).not.toBe(libraryId);
    await expect(
      call("update_bound_library", {
        libraryId,
        title: "Maps",
        overview: "North",
        customTag: "Atlas",
        kind: "plot"
      })
    ).resolves.toMatchObject({ title: "Maps" });
    const { entryId } = (await call("create_bound_entry", {
      libraryId,
      title: "Wind",
      content: "West"
    })) as { entryId: string };
    const target = { libraryId, entryId };
    const { revision } = (await call("read_entry", target)) as {
      revision: string;
    };
    const edit = { ...target, baseRevision: revision, content: "East" };
    await call("write_bound_entry", edit);
    await expect(
      call("write_bound_entry", { ...edit, content: "Stale" })
    ).rejects.toThrow();
    await call("manage_bound_entry", {
      ...target,
      action: "rename",
      title: "Sea breeze"
    });
    await call("manage_bound_entry", { ...target, action: "duplicate" });
    const move = { ...target, action: "move", targetLibraryId };
    await call("unbind_library", { libraryId: targetLibraryId });
    await expect(call("manage_bound_entry", move)).rejects.toThrow("已绑定");
    await call("bind_library", { libraryId: targetLibraryId });
    await expect(call("manage_bound_entry", move)).resolves.toMatchObject({
      libraryId: targetLibraryId,
      entryId
    });
    for (const name of [
      "manage_bound_entry",
      "write_bound_entry",
      "update_bound_library",
      "duplicate_bound_library",
      "manage_library",
      "manage_entry",
      "unbind_library"
    ]) {
      await expect(
        call(name, { libraryId: targetLibraryId, entryId, action: "delete" })
      ).rejects.toMatchObject({ code: "external.invalid_input" });
    }
    expect(
      await call("read_entry", { libraryId: targetLibraryId, entryId })
    ).toMatchObject({ content: "East" });
    expect(await call("get_library", { libraryId })).toMatchObject({
      entryCount: 1,
      title: "Maps"
    });
    expect(await f.external.trashCount()).toBe(0);
  } finally {
    await f.cleanup();
  }
}, 30000);

it.each(["material", "skill"])(
  "limits %s deletion and recovery to this directory's library operations",
  async (domain) => {
    const f = await fixture();
    try {
      const other = (
        await f.long.create(f.parent, { title: "Other", genre: "悬疑" })
      ).book.id;
      const call = (
        tool: string,
        args: Record<string, unknown>,
        id = f.book.bookId
      ) => f.external.callVirtualDirectoryTool(tool, args, id);
      const { libraryId } = (await call("create_bound_library", {
        title: "History",
        domain
      })) as { libraryId: string };
      const { entryId } = (await call("create_bound_entry", {
        libraryId,
        title: "Port",
        content: "Pier"
      })) as { entryId: string };
      for (const [tool, args] of [
        ["delete_bound_library", { libraryId }],
        ["delete_bound_entry", { libraryId, entryId }]
      ] as const) {
        await expect(call(tool, args, other)).rejects.toThrow("已绑定");
        await expect(
          call(tool, { ...args, workId: other })
        ).rejects.toMatchObject({ code: "external.invalid_input" });
        await expect(f.call(tool, args)).rejects.toMatchObject({
          code: "external.invalid_input"
        });
      }
      await expect(
        call("delete_bound_library", { libraryId, entryId })
      ).rejects.toMatchObject({ code: "external.invalid_input" });
      await call("bind_library", { libraryId }, other);
      const entry = (await call("delete_bound_entry", {
        libraryId,
        entryId
      })) as { trashId: string };
      expect(await call("get_library", { libraryId }, other)).toMatchObject({
        entryCount: 0
      });
      const lib = (await call("delete_bound_library", { libraryId })) as {
        trashId: string;
      };
      expect(await call("list_trash", {})).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({ trashId: entry.trashId }),
          expect.objectContaining({ trashId: lib.trashId })
        ])
      });
      expect(await call("list_trash", {}, other)).toEqual({ items: [] });
      for (const { trashId } of [entry, lib]) {
        await expect(
          call("restore_trash_item", { trashId }, other)
        ).rejects.toMatchObject({ code: "external.invalid_input" });
      }
      expect(
        JSON.stringify(await call("get_work_bindings", {}, other))
      ).not.toContain(libraryId);
      await call("restore_trash_item", { trashId: lib.trashId });
      await call("bind_library", { libraryId });
      const { id } = (await call("restore_trash_item", {
        trashId: entry.trashId
      })) as { id: string };
      expect(
        await call("read_entry", { libraryId, entryId: id })
      ).toMatchObject({ content: "Pier" });
      expect(await f.external.trashCount()).toBe(0);
    } finally {
      await f.cleanup();
    }
  },
  30000
);

it("flushes new libraries, entries and native skills even when global projections are off", async () => {
  const f = await fixture();
  const root = join(f.root, "mount");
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
  const run = (name: string, payload: Record<string, unknown>) =>
    service.run(
      createEnvelope("virtualDirectory." + name, payload, {
        id: "test"
      }) as VirtualDirectoryCommand
    );
  let seq = 0;
  async function send(tool: string, args: Record<string, unknown>) {
    const file = "library-" + ++seq + ".json";
    await folder.write("tasks/inbox/" + file, JSON.stringify({ tool, args }));
    const response = await vi.waitFor(
      async () => {
        const text = await folder.read("tasks/outbox/" + file);
        if (!text) throw Error("Waiting for " + tool);
        return JSON.parse(text) as {
          syncFlushed: boolean;
          virtualPath: string;
          result: { libraryId: string; entryId: string; trashId: string };
        };
      },
      { timeout: 7000 }
    );
    expect(response).toMatchObject({
      syncFlushed: true,
      virtualPath: expect.stringMatching(/^active\//u)
    });
    return response;
  }
  try {
    await run("setEnabled", { enabled: true });
    await run("setIncludeGlobalLibrary", { enabled: false });
    await run("addBooks", { bookIds: [f.book.bookId] });
    for (const domain of ["skill", "material"]) {
      const created = await send("create_bound_library", {
        domain,
        title: "Library-" + domain
      });
      const { libraryId } = created.result;
      expect(await folder.read(created.virtualPath)).toContain(libraryId);
      expect(await folder.read("active/_bindings.json")).toContain(libraryId);
      const { virtualPath, result } = await send("create_bound_entry", {
        libraryId,
        title: "Example",
        content: "Body " + domain
      });
      expect(await folder.read(virtualPath)).toBe("Body " + domain);
      let nativePath: string | undefined;
      if (domain === "material")
        expect(await folder.read("active/materials/_index.md")).toContain(
          virtualPath
        );
      else {
        const catalog = JSON.parse(
          (await folder.read(".deepwrite/catalog.json"))!
        ) as { path: string; assetKey?: string }[];
        const skill = catalog.find(
          (item) =>
            item.path.startsWith(".agents/skills/") &&
            item.assetKey?.startsWith("skill:" + libraryId + ":")
        );
        nativePath = skill!.path;
        expect(await folder.read(nativePath)).toContain("Body skill");
      }
      const detached = await send("unbind_library", { libraryId });
      expect(detached.virtualPath).toBe("active/_bindings.json");
      expect(await folder.read(detached.virtualPath)).not.toContain(libraryId);
      expect(await folder.read(virtualPath)).toBeNull();
      if (nativePath) expect(await folder.read(nativePath)).toBeNull();
      await send("bind_library", { libraryId });
      expect(await folder.read(virtualPath)).toBe("Body " + domain);
      if (nativePath)
        expect(await folder.read(nativePath)).toContain("Body skill");
      const removed = await send("delete_bound_entry", {
        libraryId,
        entryId: result.entryId
      });
      expect(removed.result.trashId).toBeTruthy();
      expect(await folder.read(virtualPath)).toBeNull();
      if (nativePath) expect(await folder.read(nativePath)).toBeNull();
      const deleted = await send("delete_bound_library", { libraryId });
      expect(deleted.result.trashId).toBeTruthy();
      expect(await folder.read(created.virtualPath)).toBeNull();
      expect(await folder.read("active/_bindings.json")).not.toContain(
        libraryId
      );
      expect(await folder.read("library/_catalog.json")).not.toContain(
        libraryId
      );
      await send("create_bound_library", {
        domain,
        title: "Replacement-" + domain
      });
    }
    const bindings = JSON.parse(
      (await folder.read("active/_bindings.json"))!
    ) as Record<string, string[]>;
    expect(bindings.linkedMaterialLibraryIds).toHaveLength(1);
    expect(bindings.linkedSkillLibraryIds).toHaveLength(1);
  } finally {
    await service.stop();
    await f.cleanup();
  }
}, 30000);
