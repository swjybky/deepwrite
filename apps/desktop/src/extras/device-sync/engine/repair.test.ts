import { describe, expect, it } from "vitest";
import { syncKey } from "@deepwrite/contracts";
import { SyncRemote } from "./remote";
import { connect, device, item, leave, MemoryDav } from "./sync-test-support";

const key = syncKey(item());
const objects = (dav: MemoryDav) =>
  [...dav.files.keys()].filter((path) => path.includes("/objects/"));

function damage(dav: MemoryDav, paths: string[]) {
  for (const path of paths) dav.files.set(path, "损坏的内容");
}

async function uploaded() {
  const dav = new MemoryDav();
  const source = device("source", dav, [item()]);
  const space = await connect(source);
  await source.service.run({ kind: "sync" });
  return { dav, source, space };
}

describe("网盘文件损坏后的修复", () => {
  it("没有原稿的设备只报损坏，原稿设备检查修复后可以取回", async () => {
    const { dav, source, space } = await uploaded();
    damage(dav, objects(dav));
    const phone = device("phone", dav);
    await connect(phone, space);

    const broken = await phone.service.run({ kind: "sync" });
    expect(broken.issues).toMatchObject([
      { key, remoteFault: "damaged", local: null }
    ]);

    // An ordinary sync never re-reads what this device uploaded.
    expect((await source.service.run({ kind: "sync" })).issues).toEqual([]);
    const repaired = await source.service.run({ kind: "sync", verify: true });
    expect(repaired.issues).toEqual([]);
    expect(repaired.progress.completed).toBe(1);

    expect((await phone.service.run({ kind: "sync" })).issues).toEqual([]);
    expect(phone.workspace.get(key)).toEqual(item());
  });

  it("有本机副本时可以用本机版本覆盖损坏的网盘版本", async () => {
    const { dav, source, space } = await uploaded();
    const phone = device("phone", dav);
    await connect(phone, space);
    await phone.service.run({ kind: "sync" });

    const before = new Set(objects(dav));
    source.workspace.set(key, item("电脑的新正文\n"));
    await source.service.run({ kind: "sync" });
    damage(
      dav,
      objects(dav).filter((path) => !before.has(path))
    );
    const broken = await phone.service.run({ kind: "sync" });
    expect(broken.issues).toMatchObject([{ key, remoteFault: "damaged" }]);
    expect(broken.issues[0]?.local).not.toBeNull();

    const fixed = await leave(phone, key, "repair-cloud");
    expect(fixed.issues).toEqual([]);
    expect(phone.workspace.get(key)).toEqual(item());

    // The repaired version supersedes the damaged one, so nothing reads it again.
    expect((await source.service.run({ kind: "sync" })).issues).toEqual([]);
    expect(source.workspace.get(key)).toEqual(item());
    const third = device("third", dav);
    await connect(third, space);
    expect((await third.service.run({ kind: "sync" })).issues).toEqual([]);
    expect(third.workspace.get(key)).toEqual(item());
  });

  it("本机版本读不了的内容不会被本机覆盖", async () => {
    const { dav, source, space } = await uploaded();
    const remote = new SyncRemote(dav, source.options.runtime);
    const newer = item("新版应用写的内容\n");
    const revision = await remote.revision(
      space,
      { ...newer, files: { ...newer.files, "extra.bin": "x" } },
      newer,
      { ...source.metadata()!.baselines[key]!.revision.clock, newer: 1 },
      []
    );
    await remote.publish({
      schemaVersion: 1,
      spaceId: space,
      deviceId: "newer",
      deviceName: "新版电脑",
      sequence: 1,
      createdAt: "2026-09-08T02:00:00.000Z",
      items: { [key]: revision },
      receipts: {}
    });

    const read = await source.service.run({ kind: "sync" });
    expect(read.issues).toMatchObject([{ key, remoteFault: "format" }]);
    expect(read.problems[0]?.exits.map((exit) => exit.kind)).toEqual([
      "update-app",
      "skip"
    ]);
    const forced = await source.service.run({
      kind: "overwrite",
      side: "cloud"
    });
    expect(forced.issues).toMatchObject([{ key, remoteFault: "format" }]);
    expect(source.workspace.get(key)).toEqual(item());
  });
});
