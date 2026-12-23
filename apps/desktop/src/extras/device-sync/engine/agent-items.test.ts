import { expect, test } from "vitest";
import {
  agentSyncItem,
  checkedSyncItem,
  createBlankDwPreset,
  createDwPresetSubagent,
  DEFAULT_AGENT_TEAM_SETTINGS,
  syncKey,
  type SyncItem,
  type SyncCommit
} from "@deepwrite/contracts";
import { connect, device, MemoryDav, item, leave } from "./sync-test-support";
import { AGENT_INDEX } from "./agent-index";
import { SyncRemote } from "./remote";

const work = item();
const preset = createBlankDwPreset({ id: "dwp_example", name: "视角" });
function library(description: string) {
  return agentSyncItem("dw-preset", preset.id, preset.name, {
    ...preset,
    description
  });
}
const saved = library("原文");
const member = createDwPresetSubagent({
  id: "writer",
  name: "主笔",
  description: "写作",
  preset,
  defaultMode: preset.modes[0]!.id,
  variantOverrides: {},
  model: { modelMode: "inherit" }
});
function profile(id: string) {
  const settings = structuredClone(DEFAULT_AGENT_TEAM_SETTINGS);
  settings.teams[0]!.subagents.push(member);
  return agentSyncItem("agent-team", id, id, {
    id,
    name: id,
    workspaceType: "short",
    settings
  });
}
const a = profile("alpha"),
  b = profile("beta");
const binding = (teams: string[]) =>
  agentSyncItem("team-binding", work.id, work.title, {
    workspaceType: "short",
    teamIds: teams
  });
const linked = binding([b.id, a.id]);
const items = [linked, saved, b, a, work];
async function devices(initial: SyncItem[] = items) {
  const dav = new MemoryDav();
  const pc = device("pc", dav, initial);
  const space = await connect(pc);
  expect((await pc.service.run({ kind: "sync" })).issues).toEqual([]);
  const phone = device("phone", dav);
  await connect(phone, space);
  return { pc, phone, dav };
}

test("旧目录只含原有类型，团队有独立预设快照，修改绑定顺序可往返", async () => {
  const { pc, phone, dav } = await devices();
  const commit = JSON.parse(
    [...dav.files].find(([path]) => path.includes("/commits/"))![1]
  ) as SyncCommit;
  expect(Object.keys(commit.items)).toEqual([syncKey(work)]);
  expect(commit.receipts[AGENT_INDEX]).toMatch(/^[0-9a-f]{64}$/);
  await phone.service.configure({
    ...phone.metadata()!.config!,
    excludedKeys: [syncKey(saved)]
  });
  expect((await phone.service.run({ kind: "sync" })).issues).toEqual([]);
  expect(phone.workspace.has(syncKey(saved))).toBe(false);
  expect(phone.workspace.get(syncKey(a))).toEqual(a);
  expect(phone.workspace.get(syncKey(linked))).toEqual(linked);
  const reverse = binding([a.id, b.id]);
  phone.workspace.set(syncKey(linked), reverse);
  expect((await phone.service.run({ kind: "sync" })).issues).toEqual([]);
  expect((await pc.service.run({ kind: "sync" })).issues).toEqual([]);
  expect(pc.workspace.get(syncKey(linked))).toEqual(reverse);
  expect(pc.workspace.get(syncKey(saved))).toEqual(saved);
  expect(
    (await pc.service.run({ kind: "sync" })).items.every(
      (row) => !row.dirty && !row.remoteDirty
    )
  ).toBe(true);
});

test("绑定的团队即使单独关闭同步也会一起带来，不留下悬空的绑定", async () => {
  const { phone } = await devices();
  await phone.service.configure({
    ...phone.metadata()!.config!,
    excludedKeys: [syncKey(a)]
  });
  const status = await phone.service.run({ kind: "sync" });
  expect(status.issues).toEqual([]);
  expect(phone.workspace.get(syncKey(linked))).toEqual(linked);
  expect(phone.workspace.get(syncKey(saved))).toEqual(saved);
  expect(phone.workspace.get(syncKey(work))).toEqual(work);
  await phone.service.configure({
    ...phone.metadata()!.config!,
    excludedKeys: []
  });
  expect((await phone.service.run({ kind: "sync" })).progress.completed).toBe(
    0
  );
});

test("预设并行编辑保留整份冲突和历史，采用远端后双端一致", async () => {
  const { phone, pc } = await devices([saved]);
  await phone.service.run({ kind: "sync" });
  pc.workspace.set(syncKey(saved), library("电脑"));
  phone.workspace.set(syncKey(saved), library("手机"));
  await pc.service.run({ kind: "sync" });
  const status = await phone.service.run({ kind: "sync" });
  expect(status.issues[0]?.reason).toEqual("conflict");
  expect(phone.workspace.get(syncKey(saved))).toEqual(library("手机"));
  const result = await leave(phone, syncKey(saved), "use-version");
  expect(result.issues).toEqual([]);
  expect(result.history.some((row) => row.key === syncKey(saved))).toBe(true);
  expect(phone.workspace.get(syncKey(saved))).toEqual(library("电脑"));
});

test("索引损坏只暂停智能体数据，修复后可重试，也不会把本地读取错误发成删除", async () => {
  const { dav, pc, phone } = await devices();
  const [path, original] = [...dav.files].find(([name]) =>
    name.includes("/agents/")
  )!;
  dav.files.set(path, "{}");
  const unreadable = [expect.objectContaining({ reason: "device-unreadable" })];
  expect((await phone.service.check()).problems).toEqual(unreadable);
  const partial = await phone.service.run({ kind: "sync" });
  expect(partial.problems).toEqual(unreadable);
  expect([...phone.workspace.values()]).toEqual([work]);
  dav.files.set(path, original);
  expect((await phone.service.run({ kind: "sync" })).problems).toEqual([]);
  expect(phone.workspace.size).toBe(items.length);
  const list = phone.options.workspace.list;
  phone.options.workspace.list = async () => ({
    items: items.filter((entry) => entry !== saved),
    issues: [{ key: "dw-preset:*", title: "预设", message: "读取失败" }]
  });
  expect((await phone.service.run({ kind: "sync" })).issues).toHaveLength(1);
  phone.options.workspace.list = list;
  expect((await pc.service.run({ kind: "sync" })).issues).toEqual([]);
  expect(pc.workspace.get(syncKey(saved))).toEqual(saved);
});

test("确认删除先解除作品引用，后删除团队", async () => {
  const { pc, phone } = await devices();
  await phone.service.run({ kind: "sync" });
  pc.workspace.clear();
  expect((await pc.service.run({ kind: "sync" })).issues).toEqual([]);
  expect((await phone.service.run({ kind: "sync" })).issues).toHaveLength(
    items.length
  );
  // In any order: whatever still points to a deleted item lets go of it first.
  for (const entry of [a, b, work, saved, linked])
    if (phone.workspace.has(syncKey(entry)))
      await leave(phone, syncKey(entry), "use-version");
  expect((await phone.service.run({ kind: "sync" })).problems).toEqual([]);
  expect(phone.workspace.size).toBe(0);
});

/** Leaves what a client that still synchronized default teams stored and published. */
async function publishLegacyDefault(
  client: ReturnType<typeof device>,
  dav: MemoryDav,
  teamId: string
) {
  const value: SyncItem = {
    kind: "team-default",
    id: "short",
    title: "short",
    files: {
      "deepwrite.json": JSON.stringify({ workspaceType: "short", teamId })
    }
  };
  const key = syncKey(value);
  const metadata = client.metadata()!;
  const previous = metadata.published!;
  const remote = new SyncRemote(dav, client.options.runtime);
  const revision = await remote.revision(
    previous.spaceId,
    value,
    value,
    { [metadata.deviceId]: 1 },
    []
  );
  const commit = {
    ...previous,
    sequence: previous.sequence + 1,
    items: { ...previous.items, [key]: revision }
  };
  await remote.publish(commit, previous);
  await client.options.metadata.write({
    ...metadata,
    published: commit,
    baselines: { ...metadata.baselines, [key]: { revision, item: value } }
  });
  return { key, revision, deviceId: metadata.deviceId };
}

test("旧版留下的默认团队不显示、不冲突，也不会变成其他设备上的删除", async () => {
  const { pc, phone, dav } = await devices();
  expect((await phone.service.run({ kind: "sync" })).issues).toEqual([]);
  const { key } = await publishLegacyDefault(pc, dav, a.id);
  const peer = await publishLegacyDefault(phone, dav, b.id);
  const spaceId = pc.metadata()!.config!.spaceId!;

  const fresh = device("fresh", dav);
  await connect(fresh, spaceId);
  expect((await fresh.service.run({ kind: "sync" })).issues).toEqual([]);
  expect([...fresh.workspace.keys()].sort()).toEqual(items.map(syncKey).sort());

  const checked = await pc.service.check();
  expect(checked.items.some((row) => row.key === key)).toBe(false);
  expect(checked.items.some((row) => row.dirty || row.remoteDirty)).toBe(false);
  const synced = await pc.service.run({ kind: "sync" });
  expect(synced.issues).toEqual([]);
  expect(synced.progress.completed).toBe(0);
  expect(pc.metadata()!.published!.items[key]).toBeUndefined();
  expect(pc.metadata()!.baselines[key]).toBeUndefined();

  const remote = new SyncRemote(dav, pc.options.runtime);
  const commits = (await remote.devices(spaceId)).map(({ commit }) => commit);
  expect(
    commits.find((commit) => commit.deviceId === peer.deviceId)?.items[key]
  ).toEqual(peer.revision);
  expect(
    (await phone.service.check()).devices.find(
      (entry) => entry.id === pc.metadata()!.deviceId
    )?.receivedCurrent
  ).toBe(true);
});

test("拒绝身份错配、重复绑定、内置团队伪装以及额外文件", () => {
  expect(() => checkedSyncItem({ ...saved, id: "other" })).toThrow();
  expect(() => binding([a.id, a.id])).toThrow();
  expect(() => profile("builtin_team_basic_long_default")).toThrow();
  expect(() =>
    checkedSyncItem({ ...a, files: { ...a.files, "draft.md": "invalid" } })
  ).toThrow();
});

test("网盘仅拒绝团队索引时，其他内容照常提交，旧预设保留且可重试", async () => {
  const { dav, pc, phone } = await devices([saved, work]);
  await phone.service.run({ kind: "sync" });
  const changed = library("等待重试");
  pc.workspace.set(syncKey(saved), changed);
  pc.workspace.set(syncKey(work), item("仍应同步的内容"));
  dav.beforePut = async (path) => {
    if (path.includes("/agents/")) throw new Error("unavailable");
  };
  const result = await pc.service.run({ kind: "sync" });
  expect(result.issues.map((i) => i.key)).toEqual(["__agents_write__"]);
  expect(result.items.find((i) => i.key === syncKey(saved))?.dirty).toBe(true);
  expect(result.progress.completed).toBe(1);
  expect((await phone.service.run({ kind: "sync" })).issues).toEqual([]);
  expect(phone.workspace.get(syncKey(work))).toEqual(item("仍应同步的内容"));
  expect(phone.workspace.get(syncKey(saved))).toEqual(saved);
  dav.beforePut = null;
  expect((await pc.service.run({ kind: "sync" })).issues).toEqual([]);
  expect((await phone.service.run({ kind: "sync" })).issues).toEqual([]);
  expect(phone.workspace.get(syncKey(saved))).toEqual(changed);
});
