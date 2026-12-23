import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  agentSyncItem,
  parseAgentSyncItem,
  createBlankDwPreset,
  syncKey
} from "@deepwrite/contracts";
import { AgentTeamConfigStore } from "../../main/agent-team-config-store";
import { DwPresetStore } from "../../utilities/dw-preset/store";
import { item, device, MemoryDav } from "./engine/sync-test-support";
import { withAgentTeamSync } from "./agent-workspace";

const dirs: string[] = [];
async function directory() {
  const path = await mkdtemp(join(tmpdir(), "deepwrite-sync-agents-"));
  dirs.push(path);
  return path;
}
afterEach(async () => {
  for (const path of dirs.splice(0))
    await rm(path, { recursive: true, force: true });
});

test("同步对预设原子写入并保留原版本，拒绝陈旧写入和冲突同名，删除进入回收站", async () => {
  const root = await directory();
  const store = new DwPresetStore({ directory: root });
  const value = {
    ...createBlankDwPreset({ id: "preset_sync", name: "同步预设" }),
    version: 9
  };
  const entry = agentSyncItem("dw-preset", value.id, value.name, value);
  const key = syncKey(entry);
  await store.applySyncedPreset(key, null, entry);
  expect(await store.get(value.id)).toEqual(value);
  expect((await store.syncInventory()).items).toEqual([entry]);
  const duplicate = agentSyncItem("dw-preset", "second", value.name, {
    ...value,
    id: "second"
  });
  await expect(
    store.applySyncedPreset(syncKey(duplicate), null, duplicate)
  ).rejects.toThrow(/同名/);
  const local = await store.save({ ...value, description: "并发写入" });
  await expect(store.applySyncedPreset(key, entry, null)).rejects.toThrow(
    /变更/
  );
  const next = agentSyncItem("dw-preset", local.id, local.name, local);
  await store.applySyncedPreset(key, next, null);
  expect((await store.listTrash())[0]?.id).toBe(value.id);
  await writeFile(join(root, "preset_sync.json"), "bad");
  expect((await store.syncInventory()).issues[0]?.key).toBe(key);
  await expect(store.applySyncedPreset(key, null, entry)).rejects.toThrow(
    /读取/
  );
});

test("团队配置队列校验来源和当前值，绑定顺序与内置团队引用重启后可解析，默认团队只留在本机", async () => {
  const root = await directory();
  const teamStore = new AgentTeamConfigStore(root);
  const work = { ...item(), kind: "long-book" as const };
  const projects = device("test", new MemoryDav(), [work]).options.workspace;
  const target = withAgentTeamSync(projects, teamStore, () => false);
  const initial = await target.list();
  expect(initial.issues).toEqual([]);
  const all = await teamStore.list();
  const long = all.teams.find(
    (t) => t.workspaceType === "long" && !t.isBuiltin
  )!;
  const builtin = all.teams.find(
    (t) => t.isBuiltin && t.workspaceType === "long"
  )!;
  expect(
    initial.items.some(
      (i) =>
        i.id === builtin.id ||
        i.title.includes("学术") ||
        i.title.includes("剧本杀")
    )
  ).toBe(false);
  const profile = { ...long, id: "peer", name: "手机团队" };
  const entry = agentSyncItem("agent-team", profile.id, profile.name, profile);
  const binding = agentSyncItem("team-binding", work.id, work.title, {
    workspaceType: "long",
    teamIds: [profile.id, builtin.id]
  });
  for (const value of [entry, binding])
    await target.apply(syncKey(value), null, value);
  await teamStore.setEnabled({ teamId: profile.id, enabled: true });
  const reopened = new AgentTeamConfigStore(root);
  const snapshot = await reopened.list();
  expect(snapshot.enabledTeamIds.long).toBe("peer");
  expect(snapshot.bookBindings?.[work.id]).toEqual(["peer", builtin.id]);
  expect(
    (await reopened.resolve("long", "long", work.id)).members.length
  ).toBeGreaterThan(0);
  const listed = await target.list();
  expect(listed.issues).toEqual([]);
  for (const value of [entry, binding])
    expect(listed.items).toContainEqual(value);
  expect(listed.items.some((i) => i.kind === "team-default")).toBe(false);
  await expect(target.apply(syncKey(entry), entry, null)).rejects.toThrow(
    /使用/
  );
  await reopened.setBookBinding({
    workspaceType: "long",
    bookId: work.id,
    teamIds: [builtin.id]
  });
  await expect(target.apply(syncKey(binding), binding, null)).rejects.toThrow();
  await reopened.rename({ teamId: profile.id, name: "本机已改名" });
  await expect(target.apply(syncKey(entry), entry, entry)).rejects.toThrow(
    /变更/
  );
  const renamed = (await target.list()).items.find((i) => i.id === "peer")!;
  expect(parseAgentSyncItem(renamed).value).toMatchObject({
    name: "本机已改名"
  });
  await target.apply(syncKey(renamed), renamed, null);
  const after = await reopened.list();
  expect(after.teams.some((t) => t.id === "peer")).toBe(false);
  expect(after.enabledTeamIds.long).toBeUndefined();
});

test("不可读的绑定文件保留作品清单，并暂停团队写入", async () => {
  const root = await directory();
  const teams = new AgentTeamConfigStore(root);
  await teams.list();
  await writeFile(join(root, "config", "agent-team-book-bindings.json"), "{}");
  const work = item();
  const target = withAgentTeamSync(
    device("test", new MemoryDav(), [work]).options.workspace,
    teams,
    () => false
  );
  const inventory = await target.list();
  expect(inventory.items).toEqual([work]);
  expect(inventory.issues.map((i) => i.key)).toEqual([
    "agent-team:*",
    "team-binding:*"
  ]);
});

test("同步自媒体文团队和作品绑定", async () => {
  const root = await directory();
  const teams = new AgentTeamConfigStore(root);
  const team = (await teams.list()).teams.find(
    (t) => t.workspaceType === "wemedia"
  )!;
  const work = item();
  work.files["deepwrite.json"] = JSON.stringify({
    bookType: "wemedia",
    id: work.id
  });
  const target = withAgentTeamSync(
    device("test", new MemoryDav(), [work]).options.workspace,
    teams,
    () => false
  );
  await teams.setBookBinding({
    bookId: work.id,
    workspaceType: "wemedia",
    teamIds: [team.id]
  });
  const inventory = await target.list();
  expect(inventory.issues).toEqual([]);
  expect(inventory.items.map(syncKey)).toEqual(
    expect.arrayContaining(["agent-team:" + team.id, "team-binding:" + work.id])
  );
});
