import { expect, test } from "vitest";
import { syncKey, type SyncItem } from "@deepwrite/contracts";
import { MemoryDav, connect, device, item, leave } from "./sync-test-support";

const library: SyncItem = {
  id: "skill_example",
  kind: "skill-library",
  title: "测试技能库",
  files: { "deepwrite.json": JSON.stringify({ id: "skill_example" }) }
};
const group: SyncItem = {
  id: "group_example",
  kind: "skill-group",
  title: "测试技能组",
  files: {
    "deepwrite.json": JSON.stringify({
      id: "group_example",
      members: { general: library.id }
    })
  }
};
const book: SyncItem = {
  ...item(),
  files: {
    ...item().files,
    "deepwrite.json": JSON.stringify({
      id: "book_example",
      linkedSkillIdsByKind: { general: [library.id] }
    })
  }
};

async function pair(initial: SyncItem[]) {
  const dav = new MemoryDav();
  const pc = device("pc", dav, initial);
  const phone = device("phone", dav);
  const space = await connect(pc);
  expect((await pc.service.run({ kind: "sync" })).issues).toEqual([]);
  await connect(phone, space);
  expect((await phone.service.run({ kind: "sync" })).issues).toEqual([]);
  return { pc, phone };
}

const names = (entry: SyncItem) => entry.files["deepwrite.json"]!;

test.each([[[library, group, book]], [[book, group, library]]])(
  "多项远端删除可按任意顺序逐个确认",
  async (order) => {
    const { pc, phone } = await pair([library, group, book]);
    pc.workspace.clear();
    expect((await pc.service.run({ kind: "sync" })).issues).toEqual([]);
    expect((await phone.service.run({ kind: "sync" })).problems).toHaveLength(
      3
    );
    for (const entry of order)
      await leave(phone, syncKey(entry), "use-version");
    expect(phone.workspace.size).toBe(0);
    for (const client of [phone, pc])
      expect((await client.service.run({ kind: "sync" })).problems).toEqual([]);
    expect(pc.workspace.size).toBe(0);
  }
);

test.each([group, book])(
  "删掉资料库时，留下的引用方只去掉这条引用：$title",
  async (dependent) => {
    const { pc, phone } = await pair([library, dependent]);
    pc.workspace.clear();
    await pc.service.run({ kind: "sync" });
    await phone.service.run({ kind: "sync" });
    await leave(phone, syncKey(library), "use-version");
    await leave(phone, syncKey(dependent), "use-local");
    expect(phone.workspace.has(syncKey(library))).toBe(false);
    expect(names(phone.workspace.get(syncKey(dependent))!)).not.toContain(
      library.id
    );
    for (const client of [phone, pc])
      expect((await client.service.run({ kind: "sync" })).problems).toEqual([]);
    expect(pc.workspace.get(syncKey(dependent))).toEqual(
      phone.workspace.get(syncKey(dependent))
    );
  }
);

test("引用方改不动时资料库先留着", async () => {
  const { pc, phone } = await pair([library, group]);
  pc.workspace.clear();
  await pc.service.run({ kind: "sync" });
  await phone.service.run({ kind: "sync" });
  const apply = phone.options.workspace.apply;
  phone.options.workspace.apply = async (...args) => {
    if (args[0] === syncKey(group)) throw new Error("test write failure");
    return apply(...args);
  };
  const result = await leave(phone, syncKey(library), "use-version");
  expect(
    result.problems.find((entry) => entry.key === syncKey(library))?.exits[0]
  ).toEqual({ kind: "retry" });
  expect(phone.workspace.get(syncKey(library))).toEqual(library);
  expect(phone.workspace.get(syncKey(group))).toEqual(group);
});
