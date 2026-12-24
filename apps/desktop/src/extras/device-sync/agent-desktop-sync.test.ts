import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  createDwPresetSubagent,
  DEFAULT_LONG_AGENT_TEAM_SETTINGS,
  syncKey,
  type SyncItem
} from "@deepwrite/contracts";
import { AgentTeamConfigStore } from "../../main/agent-team-config-store";
import { DwPresetStore } from "../../utilities/dw-preset/store";
import { withAgentTeamSync } from "./agent-workspace";
import { connect, device, item, MemoryDav } from "./engine/sync-test-support";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

async function desktop(name: string, dav: MemoryDav, works: SyncItem[] = []) {
  const root = await mkdtemp(join(tmpdir(), "deepwrite-sync-desktop-"));
  roots.push(root);
  const teams = new AgentTeamConfigStore(root);
  const presets = new DwPresetStore({ directory: join(root, "presets") });
  const client = device(name, dav, works);
  const projects = client.options.workspace;
  client.options.workspace = withAgentTeamSync(
    {
      ...projects,
      async list() {
        const inventory = await projects.list();
        const library = await presets.syncInventory();
        return {
          items: [...inventory.items, ...library.items],
          issues: [...inventory.issues, ...library.issues]
        };
      },
      apply: (key, expected, next) =>
        key.startsWith("dw-preset:")
          ? presets.applySyncedPreset(key, expected, next)
          : projects.apply(key, expected, next)
    },
    teams,
    () => false
  );
  return { ...client, root, teams, presets };
}

test("两台新电脑首次同步后共享出厂团队和默认选择，重复同步没有新增项", async () => {
  const dav = new MemoryDav();
  const a = await desktop("a", dav);
  const b = await desktop("b", dav);
  const space = await connect(a);
  expect((await a.service.run({ kind: "sync" })).issues).toEqual([]);
  await connect(b, space);
  const received = await b.service.run({ kind: "sync" });
  expect(received.issues.map((issue) => issue.title)).toEqual([]);
  expect(
    received.items.filter((row) => row.kind === "agent-team")
  ).toHaveLength(4);
  expect((await b.teams.list()).enabledTeamIds).toEqual(
    (await a.teams.list()).enabledTeamIds
  );
  expect((await a.service.run({ kind: "sync" })).progress.completed).toBe(0);
  expect((await b.service.run({ kind: "sync" })).progress.completed).toBe(0);
});

test("首次下载采用对方修改过的出厂团队，双方都自定义过的团队仍需选择", async () => {
  const dav = new MemoryDav();
  const a = await desktop("a", dav);
  const b = await desktop("b", dav);
  const source = (await a.teams.list()).teams;
  const long = source.find((t) => t.workspaceType === "long" && !t.isBuiltin)!;
  const short = source.find((t) => t.workspaceType === "short")!;
  await a.teams.rename({ teamId: long.id, name: "电脑 A 长篇" });
  await a.teams.rename({ teamId: short.id, name: "电脑 A 短篇" });
  await b.teams.rename({ teamId: short.id, name: "电脑 B 短篇" });
  const space = await connect(a);
  await a.service.run({ kind: "sync" });
  await connect(b, space);
  const result = await b.service.run({ kind: "pull" });
  expect(result.issues.map(({ key, reason }) => [key, reason])).toEqual([
    ["agent-team:" + short.id, "conflict"]
  ]);
  const { teams } = await b.teams.list();
  expect(teams.find((team) => team.id === long.id)?.name).toBe("电脑 A 长篇");
  expect(teams.find((team) => team.id === short.id)?.name).toBe("电脑 B 短篇");
});

test("从旧版升级不改已有 ID，同名旧默认团队和作品绑定能往返", async () => {
  const dav = new MemoryDav();
  const work = { ...item(), kind: "long-book" as const };
  const a = await desktop("a", dav, [work]);
  const b = await desktop("b", dav);
  for (const [client, id] of [
    [a, "old_a"],
    [b, "old_b"]
  ] as const) {
    const { teams } = await client.teams.list();
    await writeFile(
      join(client.root, "config", "agent-team-profiles.json"),
      JSON.stringify({
        version: 6,
        enabledTeamIds: {},
        teams: teams
          .filter((t) => !t.isBuiltin && t.workspaceType !== "wemedia")
          .map((t) => ({ ...t, id: id + "_" + t.workspaceType }))
      })
    );
  }
  await a.teams.setBookBinding({
    bookId: work.id,
    workspaceType: "long",
    teamIds: ["old_a_long"]
  });
  const space = await connect(a);
  await a.service.run({ kind: "sync" });
  await connect(b, space);
  expect((await b.service.run({ kind: "sync" })).issues).toEqual([]);
  expect((await a.service.run({ kind: "sync" })).issues).toEqual([]);
  const catalog = await b.teams.list();
  expect(catalog.bookBindings?.[work.id]).toEqual(["old_a_long"]);
  expect(catalog.teams.find((t) => t.id === "old_b_long")?.name).toBe(
    "默认长篇团队"
  );
  expect(catalog.teams.find((t) => t.id === "old_a_long")?.name).toBe(
    "默认长篇团队 (2)"
  );
  expect(
    catalog.teams.filter((t) => t.workspaceType === "wemedia")
  ).toHaveLength(1);
  expect((await b.service.run({ kind: "sync" })).progress.completed).toBe(0);
});

test("接收团队时避开本机非同步团队和已占用的序号，主动重命名仍能传回", async () => {
  const dav = new MemoryDav();
  const a = await desktop("a", dav);
  const b = await desktop("b", dav);
  const source = (
    await a.teams.create({ workspaceType: "long", name: "Review" })
  ).teams.find((team) => team.name === "Review")!;
  await b.teams.create({ workspaceType: "academic", name: "review" });
  await b.teams.create({ workspaceType: "long", name: "Review (2)" });
  const space = await connect(a);
  await a.service.run({ kind: "sync" });
  await connect(b, space);
  expect((await b.service.run({ kind: "sync" })).issues).toEqual([]);
  expect(
    (await b.teams.list()).teams.find((team) => team.id === source.id)?.name
  ).toBe("Review (3)");
  await b.teams.rename({ teamId: source.id, name: "新版审查" });
  expect((await b.service.run({ kind: "sync" })).issues).toEqual([]);
  expect((await a.service.run({ kind: "sync" })).issues).toEqual([]);
  expect(
    (await a.teams.list()).teams.find((team) => team.id === source.id)?.name
  ).toBe("新版审查");
});

test("下载同名预设后网盘拒绝写入索引，重试时不会把本机序号当成两端修改", async () => {
  const dav = new MemoryDav();
  const a = await desktop("a", dav);
  const b = await desktop("b", dav);
  const source = await a.presets.create("正文预设");
  const local = await b.presets.create(source.name);
  const space = await connect(a);
  await a.service.run({ kind: "sync" });
  await connect(b, space);
  dav.beforePut = async (path) => {
    if (path.includes("/agents/")) throw new Error("unavailable");
  };
  const failed = await b.service.run({ kind: "sync" });
  expect(failed.issues.map((issue) => issue.key)).toEqual(["__agents_write__"]);
  expect((await b.presets.get(source.id)).name).toBe("正文预设（2）");
  dav.beforePut = null;
  expect((await b.service.run({ kind: "sync" })).issues).toEqual([]);
  expect(await b.presets.get(local.id)).toEqual(local);
  expect((await a.service.run({ kind: "sync" })).issues).toEqual([]);
  expect(await a.presets.get(source.id)).toEqual(source);
  expect((await b.service.run({ kind: "sync" })).progress.completed).toBe(0);
});

test("同名团队和预设分别保留，按原 ID 绑定，成员的预设快照和后续修改可往返", async () => {
  const dav = new MemoryDav();
  const work = { ...item(), kind: "long-book" as const };
  const a = await desktop("a", dav, [work]);
  const b = await desktop("b", dav);
  const teamName = "长篇网文全流程创作团队";
  const input = { workspaceType: "long" as const, name: teamName };
  const source = (await a.teams.create(input)).teams.find(
    (team) => team.name === teamName
  )!;
  const existing = (await b.teams.create(input)).teams.find(
    (team) => team.name === teamName
  )!;
  const preset = await a.presets.create("正文预设");
  const other = await b.presets.create(preset.name);
  const member = createDwPresetSubagent({
    id: "writer",
    name: "作者",
    description: "写作",
    preset,
    defaultMode: preset.modes[0]!.id,
    variantOverrides: {},
    model: { modelMode: "inherit" }
  });
  const settings = structuredClone(DEFAULT_LONG_AGENT_TEAM_SETTINGS);
  settings.teams[0]!.subagents.push(member);
  await a.teams.save({ teamId: source.id, settings });
  await a.teams.setBookBinding({
    bookId: work.id,
    workspaceType: "long",
    teamIds: [source.id]
  });
  await a.teams.setEnabled({ teamId: source.id, enabled: true });
  const space = await connect(a);
  expect((await a.service.run({ kind: "sync" })).issues).toEqual([]);
  await connect(b, space);
  const received = await b.service.run({ kind: "pull" });
  expect(received.issues.map((issue) => issue.title)).toEqual([]);
  const reopened = new AgentTeamConfigStore(b.root);
  const catalog = await reopened.list();
  expect(catalog.teams).toContainEqual(existing);
  expect(catalog.teams.find((team) => team.id === source.id)?.name).toBe(
    teamName + " (2)"
  );
  expect(catalog.enabledTeamIds.long).toBeUndefined();
  expect(catalog.bookBindings?.[work.id]).toEqual([source.id]);
  expect(
    (await reopened.resolve("long", "long", work.id)).members
  ).toContainEqual(member);
  const downloaded = await b.presets.get(preset.id);
  expect(downloaded).toEqual({ ...preset, name: preset.name + "（2）" });
  expect(await b.presets.get(other.id)).toEqual(other);
  for (const key of [
    syncKey({ kind: "agent-team", id: source.id }),
    syncKey({ kind: "dw-preset", id: preset.id })
  ]) {
    expect(b.metadata()!.published!.items[key]).toEqual(
      a.metadata()!.published!.items[key]
    );
    expect(received.items.find((row) => row.key === key)?.dirty).toBe(false);
  }

  await b.presets.save({ ...downloaded, description: "电脑 B 修改" });
  expect((await b.service.run({ kind: "sync" })).issues).toEqual([]);
  expect((await a.service.run({ kind: "sync" })).issues).toEqual([]);
  expect(await a.presets.get(preset.id)).toMatchObject({
    name: preset.name,
    description: "电脑 B 修改"
  });
  await a.teams.save({
    teamId: source.id,
    settings: { ...settings, usageInstructions: "新说明" }
  });
  expect((await a.service.run({ kind: "sync" })).issues).toEqual([]);
  expect((await b.service.run({ kind: "sync" })).issues).toEqual([]);
  expect(
    (await b.teams.list()).teams.find((team) => team.id === source.id)
  ).toMatchObject({
    name: teamName + " (2)",
    settings: { usageInstructions: "新说明" }
  });
  expect((await b.service.run({ kind: "sync" })).progress.completed).toBe(0);
  expect((await a.service.run({ kind: "sync" })).progress.completed).toBe(0);
});
