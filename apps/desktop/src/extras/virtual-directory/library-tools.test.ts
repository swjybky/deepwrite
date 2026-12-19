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

it("appends library bindings only to the mapped book and checks live membership for each entry", async () => {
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
    await f.call("update_work_bindings", {
      workId: bookId,
      baseRevision: (await bindings(bookId)).revision,
      linkedMaterialLibraryIds: []
    });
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
          result: { libraryId: string };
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
      const { virtualPath } = await send("create_bound_entry", {
        libraryId,
        title: "Example",
        content: "Body " + domain
      });
      expect(await folder.read(virtualPath)).toBe("Body " + domain);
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
        expect(await folder.read(skill!.path)).toContain("Body skill");
      }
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
