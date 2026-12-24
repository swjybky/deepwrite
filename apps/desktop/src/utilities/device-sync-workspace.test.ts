import { readFile, readdir, writeFile, realpath } from "node:fs/promises";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUILTIN_MATERIAL_BASIC_LONG_DRAFT_ID,
  BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID,
  BUILTIN_MATERIAL_BASIC_LONG_PLOT_ID,
  BUILTIN_MATERIAL_GROUP_BASIC_LONG_ID,
  BUILTIN_SKILL_BASIC_LONG_TEAM_OPS_ID,
  BUILTIN_TEAM_BASIC_LONG_DEFAULT_ID,
  DeviceSyncInventorySchema,
  copySyncItem,
  syncCopyTitle,
  syncDependencies,
  syncItemSchema,
  sameSyncContent,
  syncKey,
  type SyncItem
} from "@deepwrite/contracts";
import {
  catalogFixture,
  FolderCatalogStore,
  makeTemporaryRoot,
  join,
  describe,
  it,
  expect
} from "./folder-catalog-store.test-support";
import { LongWorkspaceService } from "./long-workspace-service";
import { DesktopSyncWorkspace } from "./device-sync-workspace";
import { syncRegistrations } from "./device-sync-inventory";
import { validateDesktopSyncItem } from "./device-sync-files";
import { MaterialQueryService } from "./material-query-service";
import { LibraryManagementService } from "./library-management-service";
import { AgentTeamConfigStore } from "../main/agent-team-config-store";

const mobileFixturePath = fileURLToPath(
  new URL("./fixtures/device-sync-mobile.json", import.meta.url)
);
async function fixture() {
  const root = await realpath(
    await makeTemporaryRoot("deepwrite-device-sync-")
  );
  const userDataPath = join(root, "user-data");
  const catalog = new FolderCatalogStore({ userDataPath });
  const long = new LongWorkspaceService({ userDataPath });
  const workspace = new DesktopSyncWorkspace(
    userDataPath,
    async () => catalog,
    long
  );
  return { root, userDataPath, catalog, long, workspace };
}
describe("双端同步 Core 事务与桌面真实契约", () => {
  it("接收手机短篇、剧本、长篇后可被桌面打开，往返身份一致", async () => {
    const { workspace, root, userDataPath } = await fixture();
    const items = syncItemSchema
      .array()
      .parse(JSON.parse(await readFile(mobileFixturePath, "utf8")));
    for (const item of items) {
      validateDesktopSyncItem(item);
      await workspace.apply(syncKey(item), null, item, root);
    }
    const result = DeviceSyncInventorySchema.parse(await workspace.list());
    expect(result.issues).toEqual([]);
    expect(result.items).toHaveLength(3);
    // New synced folders are named by title, like locally created projects.
    expect(
      (await syncRegistrations(userDataPath))
        .map((entry) => relative(root, entry.root))
        .sort()
    ).toEqual(
      ["往返验收作品", "往返验收作品-2", "往返验收作品-3"].map((name) =>
        join("books", name)
      )
    );
    for (const item of items)
      expect(
        sameSyncContent(
          result.items.find((v) => syncKey(v) === syncKey(item)) ?? null,
          item
        )
      ).toBe(true);
  });
  it("两份都留时，另存的作品是能独立打开的新作品", async () => {
    const { workspace, root } = await fixture();
    const items = syncItemSchema
      .array()
      .parse(JSON.parse(await readFile(mobileFixturePath, "utf8")));
    for (const [index, item] of items.entries()) {
      await workspace.apply(syncKey(item), null, item, root);
      const title = syncCopyTitle(item.title, "手机", new Set());
      const copy = copySyncItem(item, `0123456789abcdef${index}`, title);
      await workspace.apply(syncKey(copy), null, copy, root);
      // Ids of parts inside a work may contain its id; only a whole reference would point back at the original.
      expect(Object.values(copy.files).join("")).not.toContain(`"${item.id}"`);
    }
    const result = await workspace.list();
    expect(result.issues).toEqual([]);
    expect(result.items).toHaveLength(items.length * 2);
    expect(result.items.map((item) => item.title)).toContain(
      `${items[0]!.title}（手机）`
    );
  });
  it("保护后来写入的正文，删除移入恢复区并可重新注册", async () => {
    const { workspace, root, userDataPath, catalog } = await fixture();
    await catalog.createShortBook({ title: "事务测试", genre: "悬疑" }, root);
    const original = (await workspace.list()).items[0];
    if (!original) throw new Error("missing");
    const path = Object.keys(original.files).find((v) => v.endsWith(".md"));
    if (!path) throw new Error("missing");
    const next = {
      ...original,
      files: { ...original.files, [path]: "同步后的内容" }
    };
    await workspace.apply(syncKey(original), original, next, root);
    const registration = (await syncRegistrations(userDataPath))[0];
    if (!registration) throw new Error("missing");
    await writeFile(join(registration.root, path), "外部新编辑");
    await expect(
      workspace.apply(syncKey(original), next, original, root)
    ).rejects.toThrow("新修改");
    expect(await readFile(join(registration.root, path), "utf8")).toBe(
      "外部新编辑"
    );
    const current = (await workspace.list()).items[0];
    if (!current) throw new Error("missing");
    await workspace.apply(syncKey(current), current, null, root);
    expect((await workspace.list()).items).toHaveLength(0);
    await workspace.apply(syncKey(current), null, current, root);
    expect((await workspace.list()).items).toHaveLength(1);
  });
  it.each(["short", "long"] as const)(
    "本机作品读不了时换上取回的版本，旧文件夹留在原处：%s",
    async (type) => {
      const { workspace, root, userDataPath, catalog, long } = await fixture();
      if (type === "short")
        await catalog.createShortBook({ title: "读不了", genre: "悬疑" }, root);
      else await long.create(root, { title: "读不了", genre: "悬疑" });
      const [original] = (await workspace.list()).items;
      if (!original) throw new Error("missing");
      const [before] = await syncRegistrations(userDataPath);
      const manifest = join(before!.root, "deepwrite.json");
      await writeFile(manifest, "broken manifest");
      expect((await workspace.list()).issues).toHaveLength(1);
      await expect(
        workspace.apply(syncKey(original), null, original, root)
      ).rejects.toThrow("不可读");

      await workspace.apply(syncKey(original), null, original, root, {
        replaceUnreadable: true
      });
      const after = await workspace.list();
      expect(after.issues).toEqual([]);
      expect(after.items).toHaveLength(1);
      expect(sameSyncContent(after.items[0]!, original)).toBe(true);
      const [registration] = await syncRegistrations(userDataPath);
      expect(registration?.root).not.toBe(before!.root);
      expect(await readFile(manifest, "utf8")).toBe("broken manifest");
    }
  );
  it("重启发现外部新编辑时隔离原计划，保留正文并允许重新比较", async () => {
    const { workspace, root, userDataPath, catalog } = await fixture();
    await catalog.createShortBook({ title: "恢复保护", genre: "悬疑" }, root);
    const item = (await workspace.list()).items[0];
    if (!item) throw new Error("missing");
    const registration = (await syncRegistrations(userDataPath))[0];
    if (!registration) throw new Error("missing");
    const path = Object.keys(item.files).find((p) => p.endsWith(".md"));
    if (!path) throw new Error("missing");
    const next = { ...item, files: { ...item.files, [path]: "远端原计划" } };
    await writeFile(
      join(userDataPath, "device-sync-workspace-intent.json"),
      JSON.stringify({
        schemaVersion: 1,
        key: syncKey(item),
        root: registration.root,
        item: next,
        previous: item,
        removal: null
      })
    );
    await writeFile(join(registration.root, path), "中断期间的新编辑");
    await expect(workspace.recover()).rejects.toThrow("恢复计划已暂停");
    await expect(workspace.recover()).resolves.toBeUndefined();
    expect(await readFile(join(registration.root, path), "utf8")).toBe(
      "中断期间的新编辑"
    );
  });
  it("导出 PC 原生作品和资料库，供手机往返契约验收", async () => {
    const { workspace, root, catalog, long } = await fixture();
    await catalog.migrateSnapshot(catalogFixture());
    await catalog.createScriptBook({ title: "原生剧本", genre: "悬疑" }, root);
    await long.create(root, { title: "原生长篇", genre: "悬疑" });
    const inventory = await workspace.list();
    expect(inventory.issues).toEqual([]);
    expect(inventory.items).toHaveLength(7);
    if (process.env.DEVICE_SYNC_EXPORT_FIXTURE === "1")
      await writeFile(
        "/tmp/device-sync-desktop-fixtures.json",
        JSON.stringify(inventory.items, null, 2)
      );
  });
  it("远端删除未绑定技能收纳区时可完成同步且不残留不可用注册项", async () => {
    const { workspace, root, userDataPath, catalog } = await fixture();
    const created = await catalog.createUnboundEntry({
      domain: "skill",
      title: "未绑定技能条目",
      content: "正文",
      libraryType: "short",
      stageId: "draft"
    });
    const item = (await workspace.list()).items.find(
      (entry) => entry.id === created.libraryId
    );
    expect(item).toBeDefined();
    await workspace.apply(syncKey(item!), item!, null, root);
    const index = await catalog.indexSnapshot();
    expect(index.projectDiagnostics).toBeUndefined();
    expect(index.skills).toEqual([]);
    const registry = JSON.parse(
      await readFile(catalog.registryPath, "utf8")
    ) as {
      projects: unknown[];
      libraryOrganization?: { unboundLibraryIds: string[] };
    };
    expect(registry.projects).toEqual([]);
    expect(registry.libraryOrganization?.unboundLibraryIds).toEqual([]);
    await expect(
      readFile(join(userDataPath, "device-sync-workspace-intent.json"))
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readdir(userDataPath)).not.toContain("device-sync-paused");
  });

  it("绑定内置素材、内置技能与内置默认长篇团队的作品同步往返后自动映射本地内置资源，且跳过内置实体", async () => {
    const sourceRoot = await realpath(
      await makeTemporaryRoot("deepwrite-device-sync-builtin-src-")
    );
    const sourceUserData = join(sourceRoot, "user-data");
    const sourceCatalog = new FolderCatalogStore({
      userDataPath: sourceUserData,
      includeBuiltinLibraries: true
    });
    const sourceLong = new LongWorkspaceService({
      userDataPath: sourceUserData
    });
    const sourceWorkspace = new DesktopSyncWorkspace(
      sourceUserData,
      async () => sourceCatalog,
      sourceLong
    );
    const sourceTeams = new AgentTeamConfigStore(sourceUserData);

    const customMat = await sourceCatalog.createLibrary({
      domain: "material",
      name: "自定义人物素材",
      materialKind: "character",
      parentDirectory: join(sourceRoot, "materials")
    });
    await sourceCatalog.createLibraryEntry({
      domain: "material",
      libraryId: customMat.resource.id,
      stageId: "character",
      title: "自定义人物条目",
      content: "自定义素材正文"
    });
    const customSkill = await sourceCatalog.createLibrary({
      domain: "skill",
      name: "自定义通用技能",
      skillKind: "general",
      parentDirectory: join(sourceRoot, "skills")
    });

    const longBook = await sourceLong.create(join(sourceRoot, "books"), {
      title: "内置资源长篇",
      genre: "悬疑",
      linkedMaterialIdsByKind: {
        character: [
          BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID,
          customMat.resource.id
        ],
        gimmick: [],
        plot: [BUILTIN_MATERIAL_BASIC_LONG_PLOT_ID],
        draft: [BUILTIN_MATERIAL_BASIC_LONG_DRAFT_ID],
        other: []
      },
      linkedSkillIdsByKind: {
        general: [
          BUILTIN_SKILL_BASIC_LONG_TEAM_OPS_ID,
          customSkill.resource.id
        ],
        plot: [],
        style: [],
        other: []
      }
    });
    await sourceTeams.setBookBinding({
      bookId: longBook.summary.id,
      workspaceType: "long",
      teamIds: [BUILTIN_TEAM_BASIC_LONG_DEFAULT_ID]
    });

    const shortBook = await sourceCatalog.createShortBook(
      {
        title: "内置资源短篇",
        genre: "悬疑",
        linkedMaterialIdsByKind: {
          character: [BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID],
          gimmick: [],
          plot: [],
          draft: [],
          other: []
        },
        linkedSkillIdsByKind: {
          general: [BUILTIN_SKILL_BASIC_LONG_TEAM_OPS_ID],
          plot: [],
          style: [],
          other: []
        }
      },
      join(sourceRoot, "books")
    );

    // 即使注册表意外残留内置资料库记录，syncRegistrations 与 list 也必须忽略它
    const registryRaw = JSON.parse(
      await readFile(sourceCatalog.registryPath, "utf8")
    ) as { projects: Array<Record<string, unknown>> };
    registryRaw.projects.push({
      id: BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID,
      domain: "material-library",
      projectDirectory: join(sourceRoot, "stale-builtin-material"),
      registeredAt: "2026-11-25T14:07:27.000Z"
    });
    await writeFile(
      sourceCatalog.registryPath,
      JSON.stringify(registryRaw, null, 2)
    );

    const exported = await sourceWorkspace.list();
    expect(exported.issues).toEqual([]);
    expect(exported.items.map(syncKey).sort()).toEqual(
      [
        `book:${shortBook.resource.id}`,
        `long-book:${longBook.summary.id}`,
        `material-library:${customMat.resource.id}`,
        `skill-library:${customSkill.resource.id}`
      ].sort()
    );

    const exportedLong = exported.items.find(
      (entry) => entry.id === longBook.summary.id
    )!;
    expect(syncDependencies(exportedLong)).toEqual([
      `material-library:${customMat.resource.id}`,
      `skill-library:${customSkill.resource.id}`
    ]);

    // validateDesktopSyncItem 拒绝内置资料库/分组实体
    const builtinEntity: SyncItem = {
      id: BUILTIN_MATERIAL_GROUP_BASIC_LONG_ID,
      kind: "material-group",
      title: "基础长篇",
      files: {
        "deepwrite.json": JSON.stringify({
          schemaVersion: 1,
          revision: 0,
          kind: "deepwrite.material-group",
          id: BUILTIN_MATERIAL_GROUP_BASIC_LONG_ID,
          title: "基础长篇",
          members: {},
          createdAt: "2026-11-25T14:07:27.000Z",
          updatedAt: "2026-11-25T14:07:27.000Z"
        })
      }
    };
    expect(() => validateDesktopSyncItem(builtinEntity)).toThrow(
      "内置资料库和分组不作为用户项目同步"
    );

    // 同步应用到全新对端 PC，验证自动映射本地内置素材、内置技能与内置长篇团队
    const targetRoot = await realpath(
      await makeTemporaryRoot("deepwrite-device-sync-builtin-dst-")
    );
    const targetUserData = join(targetRoot, "user-data");
    const targetCatalog = new FolderCatalogStore({
      userDataPath: targetUserData,
      includeBuiltinLibraries: true
    });
    const targetLong = new LongWorkspaceService({
      userDataPath: targetUserData
    });
    const targetWorkspace = new DesktopSyncWorkspace(
      targetUserData,
      async () => targetCatalog,
      targetLong
    );
    for (const entry of exported.items) {
      await targetWorkspace.apply(syncKey(entry), null, entry, targetRoot);
    }

    const materialQuery = new MaterialQueryService(targetCatalog, targetLong);
    const queriedLong = await materialQuery.query({
      scope: {
        bookType: "long",
        bookId: longBook.summary.id,
        stageId: "character",
        kinds: ["character"]
      },
      mode: "list",
      limit: 32
    });
    expect(
      queriedLong.entries.some(
        (entry) => entry.libraryId === BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID
      )
    ).toBe(true);
    expect(
      queriedLong.entries.some(
        (entry) => entry.libraryId === customMat.resource.id
      )
    ).toBe(true);

    const libraryManagement = new LibraryManagementService(
      targetCatalog,
      targetLong
    );
    const managedLong = await libraryManagement.query({
      scope: { bookType: "long", bookId: longBook.summary.id }
    });
    expect(
      managedLong.libraries.find(
        (entry) => entry.libraryId === BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID
      )?.readOnly
    ).toBe(true);
    expect(
      managedLong.libraries.find(
        (entry) => entry.libraryId === BUILTIN_SKILL_BASIC_LONG_TEAM_OPS_ID
      )?.readOnly
    ).toBe(true);
    expect(
      managedLong.libraries.find(
        (entry) => entry.libraryId === customMat.resource.id
      )?.readOnly
    ).toBe(false);

    const targetTeams = new AgentTeamConfigStore(targetUserData);
    expect(
      (await targetTeams.list()).teams.some(
        (team) => team.id === BUILTIN_TEAM_BASIC_LONG_DEFAULT_ID
      )
    ).toBe(true);
  });
});
