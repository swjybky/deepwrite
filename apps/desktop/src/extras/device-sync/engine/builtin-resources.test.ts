import { expect, test } from "vitest";
import {
  BUILTIN_MATERIAL_BASIC_LONG_DRAFT_ID,
  BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID,
  BUILTIN_MATERIAL_BASIC_LONG_PLOT_ID,
  BUILTIN_MATERIAL_GROUP_BASIC_LONG_ID,
  BUILTIN_SKILL_BASIC_LONG_TEAM_OPS_ID,
  isBuiltinSyncItem,
  syncDependencies,
  syncKey,
  type SyncItem
} from "@deepwrite/contracts";
import { MemoryDav, connect, device, item } from "./sync-test-support";

function bookWithBindings(options: {
  id?: string;
  kind?: "book" | "long-book";
  title?: string;
  materials?: {
    character?: string[];
    plot?: string[];
    draft?: string[];
    gimmick?: string[];
    other?: string[];
  };
  skills?: {
    general?: string[];
    plot?: string[];
    style?: string[];
    other?: string[];
  };
  draftBody?: string;
}): SyncItem {
  const id = options.id ?? "longbook_builtin_sync";
  const kind = options.kind ?? "long-book";
  const title = options.title ?? "绑定内置资源作品";
  return {
    id,
    kind,
    title,
    files: {
      "deepwrite.json": JSON.stringify({
        schemaVersion: kind === "long-book" ? 1 : 4,
        kind: `deepwrite.${kind}`,
        id,
        title,
        linkedMaterialIdsByKind: {
          character: options.materials?.character ?? [],
          gimmick: options.materials?.gimmick ?? [],
          plot: options.materials?.plot ?? [],
          draft: options.materials?.draft ?? [],
          other: options.materials?.other ?? []
        },
        linkedSkillIdsByKind: {
          general: options.skills?.general ?? [],
          plot: options.skills?.plot ?? [],
          style: options.skills?.style ?? [],
          other: options.skills?.other ?? []
        }
      }),
      "draft.md": options.draftBody ?? "正文内容\n"
    }
  };
}

const customMaterial: SyncItem = {
  id: "materiallib_custom_1",
  kind: "material-library",
  title: "自定义素材库",
  files: {
    "deepwrite.json": JSON.stringify({
      id: "materiallib_custom_1",
      kind: "deepwrite.material-library",
      title: "自定义素材库"
    })
  }
};

const customSkill: SyncItem = {
  id: "skilllib_custom_1",
  kind: "skill-library",
  title: "自定义技能库",
  files: {
    "deepwrite.json": JSON.stringify({
      id: "skilllib_custom_1",
      kind: "deepwrite.skill-library",
      title: "自定义技能库"
    })
  }
};

test("绑定内置素材和内置技能的作品在 PC <-> 对端双向同步时不被依赖检查阻断，且不传输内置实体", async () => {
  const builtinBook = bookWithBindings({
    materials: {
      character: [BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID],
      plot: [BUILTIN_MATERIAL_BASIC_LONG_PLOT_ID],
      draft: [BUILTIN_MATERIAL_BASIC_LONG_DRAFT_ID]
    },
    skills: {
      general: [BUILTIN_SKILL_BASIC_LONG_TEAM_OPS_ID]
    }
  });

  expect(syncDependencies(builtinBook)).toEqual([]);

  const dav = new MemoryDav();
  const pc = device("pc", dav, [builtinBook]);
  const phone = device("phone", dav);
  const space = await connect(pc);

  const pcUpload = await pc.service.sync([], true);
  expect(pcUpload.issues).toEqual([]);

  await connect(phone, space);
  const phoneDownload = await phone.service.sync([], true);
  expect(phoneDownload.issues).toEqual([]);
  expect(phone.workspace.get(syncKey(builtinBook))).toEqual(builtinBook);

  // 对端修改正文后反向同步回 PC，同样不因内置资源阻断
  const edited = {
    ...builtinBook,
    files: {
      ...builtinBook.files,
      "draft.md": "手机端更新后的正文\n"
    }
  };
  phone.workspace.set(syncKey(builtinBook), edited);
  expect((await phone.service.sync()).issues).toEqual([]);

  const pcDownload = await pc.service.sync();
  expect(pcDownload.issues).toEqual([]);
  expect(pc.workspace.get(syncKey(builtinBook))).toEqual(edited);
  expect([...pc.workspace.keys()]).toEqual([syncKey(builtinBook)]);
});

test("内置资源与用户自定义资源混合绑定时，仅检查自定义资源依赖且保留自定义资源同步与删除保护", async () => {
  const mixedBook = bookWithBindings({
    id: "longbook_mixed",
    title: "混合绑定长篇",
    materials: {
      character: [BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID, customMaterial.id],
      plot: [BUILTIN_MATERIAL_BASIC_LONG_PLOT_ID],
      draft: [BUILTIN_MATERIAL_BASIC_LONG_DRAFT_ID]
    },
    skills: {
      general: [BUILTIN_SKILL_BASIC_LONG_TEAM_OPS_ID, customSkill.id]
    }
  });

  expect(syncDependencies(mixedBook)).toEqual([
    syncKey(customMaterial),
    syncKey(customSkill)
  ]);

  const dav = new MemoryDav();
  const pc = device("pc", dav, [mixedBook]);
  const space = await connect(pc);

  // 缺少自定义资源时仍阻断，且缺失列表只含自定义资源
  const blocked = await pc.service.sync([], true);
  expect(blocked.issues).toEqual([
    expect.objectContaining({
      key: syncKey(mixedBook),
      reason: "unsupported",
      paths: [syncKey(customMaterial), syncKey(customSkill)]
    })
  ]);

  // 补齐自定义资源后正常双向同步
  pc.workspace.set(syncKey(customMaterial), customMaterial);
  pc.workspace.set(syncKey(customSkill), customSkill);
  expect((await pc.service.sync()).issues).toEqual([]);

  const phone = device("phone", dav);
  await connect(phone, space);
  expect((await phone.service.sync([], true)).issues).toEqual([]);
  expect([...phone.workspace.keys()].sort()).toEqual(
    [syncKey(mixedBook), syncKey(customMaterial), syncKey(customSkill)].sort()
  );

  // 删除自定义素材库时仍受作品引用保护
  pc.workspace.delete(syncKey(customMaterial));
  const deleteBlocked = await pc.service.sync();
  expect(deleteBlocked.issues).toEqual([
    expect.objectContaining({
      key: syncKey(customMaterial),
      reason: "unsupported"
    })
  ]);
});

test("远端意外包含内置资料库或分组实体时，PC 端通过 supportsItem 跳过而不阻断同步和初始化", async () => {
  const builtinMaterialEntity: SyncItem = {
    id: BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID,
    kind: "material-library",
    title: "基础长篇·取名素材库",
    files: {
      "deepwrite.json": JSON.stringify({
        id: BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID,
        kind: "deepwrite.material-library",
        title: "基础长篇·取名素材库"
      })
    }
  };
  const builtinGroupEntity: SyncItem = {
    id: BUILTIN_MATERIAL_GROUP_BASIC_LONG_ID,
    kind: "material-group",
    title: "基础长篇",
    files: {
      "deepwrite.json": JSON.stringify({
        id: BUILTIN_MATERIAL_GROUP_BASIC_LONG_ID,
        kind: "deepwrite.material-group",
        title: "基础长篇",
        memberIds: [BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID]
      })
    }
  };
  const normalBook = item("普通正文\n", "book_normal");

  const dav = new MemoryDav();
  const legacyRemote = device("legacy", dav, [
    builtinMaterialEntity,
    builtinGroupEntity,
    normalBook
  ]);
  const space = await connect(legacyRemote);
  expect((await legacyRemote.service.sync([], true)).issues).toEqual([]);

  const pc = device("pc", dav);
  pc.options.workspace.supportsItem = (entry) =>
    entry.id !== BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID &&
    entry.id !== BUILTIN_MATERIAL_GROUP_BASIC_LONG_ID;
  pc.options.workspace.validate = async (entry) => {
    if (
      entry.id === BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID ||
      entry.id === BUILTIN_MATERIAL_GROUP_BASIC_LONG_ID
    ) {
      throw new Error("内置资料库和分组不作为用户项目同步。");
    }
  };
  await connect(pc, space);
  const synced = await pc.service.sync([], true);
  expect(synced.issues).toEqual([]);
  expect([...pc.workspace.keys()]).toEqual([syncKey(normalBook)]);
  expect((await pc.service.sync()).issues).toEqual([]);
});

test("PC 端从远端初始化本机时，允许作品绑定内置资源并跳过远端残留的内置实体", async () => {
  const builtinBook = bookWithBindings({
    id: "longbook_init_builtin",
    title: "初始化内置资源长篇",
    materials: {
      character: [BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID, customMaterial.id],
      plot: [BUILTIN_MATERIAL_BASIC_LONG_PLOT_ID],
      draft: [BUILTIN_MATERIAL_BASIC_LONG_DRAFT_ID]
    },
    skills: {
      general: [BUILTIN_SKILL_BASIC_LONG_TEAM_OPS_ID]
    }
  });
  const builtinSkillEntity: SyncItem = {
    id: BUILTIN_SKILL_BASIC_LONG_TEAM_OPS_ID,
    kind: "skill-library",
    title: "基础长篇团队操作技能库",
    files: {
      "deepwrite.json": JSON.stringify({
        id: BUILTIN_SKILL_BASIC_LONG_TEAM_OPS_ID,
        kind: "deepwrite.skill-library",
        title: "基础长篇团队操作技能库"
      })
    }
  };

  const dav = new MemoryDav();
  const remotePhone = device("phone", dav, [
    builtinBook,
    customMaterial,
    builtinSkillEntity
  ]);
  const space = await connect(remotePhone);
  expect((await remotePhone.service.sync([], true)).issues).toEqual([]);

  const pc = device("pc", dav);
  pc.options.workspace.supportsItem = (entry) =>
    entry.id !== BUILTIN_SKILL_BASIC_LONG_TEAM_OPS_ID;
  pc.options.workspace.initialization = {
    inspect: async () => ({
      fingerprint: "fp_empty",
      itemCount: pc.workspace.size
    }),
    replace: async (items, nextMetadata) => {
      pc.workspace.clear();
      for (const entry of items) pc.workspace.set(syncKey(entry), entry);
      await pc.options.metadata.write(nextMetadata);
    }
  };
  await connect(pc, space);
  const preview = await pc.service.previewInitialization(
    remotePhone.metadata()!.deviceId
  );
  expect(preview.itemCount).toBe(2);
  expect(preview.skippedUnsupportedCount).toBe(1);
  await pc.service.initializeFromRemote(preview.token);
  expect([...pc.workspace.keys()].sort()).toEqual(
    [syncKey(builtinBook), syncKey(customMaterial)].sort()
  );
  expect((await pc.service.sync()).issues).toEqual([]);
});

test("an upgraded device preserves the existing built-in revision while publishing a real library deletion", async () => {
  const builtin = {
    ...customMaterial,
    id: BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID
  };
  const builtinKey = syncKey(builtin);
  const customKey = syncKey(customMaterial);
  const dav = new MemoryDav();
  const pc = device("pc", dav, [builtin, customMaterial]);
  const space = await connect(pc);
  expect((await pc.service.sync([], true)).issues).toEqual([]);
  const previous = pc.metadata()!.published!.items[builtinKey]!;
  expect(previous.files).not.toBeNull();
  const legacy = device("legacy", dav);
  await connect(legacy, space);
  expect((await legacy.service.sync([], true)).issues).toEqual([]);

  pc.options.workspace.supportsItem = (entity) => !isBuiltinSyncItem(entity);
  pc.workspace.clear();
  expect((await pc.service.sync()).issues).toEqual([]);
  expect(pc.metadata()!.baselines[builtinKey]).toEqual({
    revision: previous,
    item: null
  });
  expect(pc.metadata()!.published!.items[builtinKey]).toEqual(previous);
  expect(pc.metadata()!.published!.items[customKey]!.files).toBeNull();

  expect((await pc.service.sync()).issues).toEqual([]);
  expect(
    (await legacy.service.sync()).issues.map((issue) => issue.key)
  ).toEqual([customKey]);
  expect(legacy.workspace.get(builtinKey)).toEqual(builtin);
});

test("initialization from a peer without the legacy built-in retains our published version", async () => {
  const builtin = {
    ...customMaterial,
    id: BUILTIN_MATERIAL_BASIC_LONG_NAMING_ID
  };
  const dav = new MemoryDav();
  const peer = device("peer", dav, [item()]);
  const space = await connect(peer);
  expect((await peer.service.sync([], true)).issues).toEqual([]);
  const pc = device("pc", dav, [builtin]);
  await connect(pc, space);
  expect((await pc.service.sync([], true)).issues).toEqual([]);
  const key = syncKey(builtin);
  const original = pc.metadata()!.published!.items[key]!;
  pc.options.workspace.supportsItem = (entry) => !isBuiltinSyncItem(entry);
  pc.workspace.delete(key);
  pc.options.workspace.initialization = {
    inspect: async () => ({
      fingerprint: "fixture",
      itemCount: pc.workspace.size
    }),
    replace: async (_items, metadata) => pc.options.metadata.write(metadata)
  };
  const preview = await pc.service.previewInitialization(
    peer.metadata()!.deviceId
  );
  await pc.service.initializeFromRemote(preview.token);
  expect(pc.metadata()!.baselines[key]).toEqual({
    revision: original,
    item: null
  });
  expect((await pc.service.sync()).issues).toEqual([]);
  expect(pc.metadata()!.published!.items[key]).toEqual(original);
});
