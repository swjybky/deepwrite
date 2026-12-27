import { SyncTransportError, type SyncItem } from "@deepwrite/contracts";
import { expect, test } from "vitest";
import { MemoryDav, connect, device, item } from "./sync-test-support";

const DROPPED = "网盘连接被拒绝或中断，请检查网络后重试。";
const works = (count: number) =>
  Array.from({ length: count }, (_, i) => item(`正文 ${i}`, `book_${i}`));

/** The drive stops taking files once this many packs arrived. */
function dropAfter(dav: MemoryDav, packs: number) {
  let stored = 0;
  dav.beforePut = async (path) => {
    if (stored >= packs) throw new Error(DROPPED);
    if (path.includes("/objects/")) stored++;
  };
}

test("works uploaded before the drive stopped answering reach the other device", async () => {
  const dav = new MemoryDav();
  const pc = device("pc", dav, works(45));
  const phone = device("phone", dav);
  await connect(phone, await connect(pc));
  dropAfter(dav, 30);
  await expect(pc.service.run({ kind: "sync" })).rejects.toThrow(DROPPED);
  dav.beforePut = null;
  await phone.service.run({ kind: "sync" });
  expect(phone.workspace.size).toBeGreaterThanOrEqual(20);
  expect(phone.workspace.size).toBeLessThan(45);

  // A work edited after the interruption is an ordinary change, not a conflict with its own upload.
  pc.workspace.set("book:book_0", item("断线后又改", "book_0"));
  const resumed = await pc.service.run({ kind: "sync" });
  expect(resumed.problems).toEqual([]);
  await phone.service.run({ kind: "sync" });
  expect(phone.workspace.size).toBe(45);
  expect(phone.workspace.get("book:book_0")?.files["draft.md"]).toBe(
    "断线后又改"
  );
});

test("a deleted library stays registered until no work in the cloud points to it", async () => {
  const library: SyncItem = {
    id: "skill_example",
    kind: "skill-library",
    title: "测试技能库",
    files: { "deepwrite.json": JSON.stringify({ id: "skill_example" }) }
  };
  const reader = item("引用技能库", "book_reader");
  reader.files["deepwrite.json"] = JSON.stringify({
    id: "book_reader",
    linkedSkillIdsByKind: { general: [library.id] }
  });
  const dav = new MemoryDav();
  const pc = device("pc", dav, [library, reader]);
  const phone = device("phone", dav);
  await connect(phone, await connect(pc));
  await pc.service.run({ kind: "sync" });
  await phone.service.run({ kind: "sync" });
  pc.workspace.delete("skill-library:skill_example");
  for (const work of works(45)) pc.workspace.set(`book:${work.id}`, work);
  dropAfter(dav, 30);
  await expect(pc.service.run({ kind: "sync" })).rejects.toThrow(DROPPED);
  dav.beforePut = null;
  const interrupted = await phone.service.run({ kind: "sync" });
  expect(interrupted.problems).toEqual([]);
  expect(phone.workspace.size).toBeGreaterThan(15);
  await pc.service.run({ kind: "sync" });
  const finished = await phone.service.run({ kind: "sync" });
  expect(finished.problems.map(({ key, reason }) => [key, reason])).toEqual([
    ["skill-library:skill_example", "deleted-in-cloud"]
  ]);
});

test("a run stops once several works in a row get no answer, and keeps what it has", async () => {
  const dav = new MemoryDav();
  const pc = device("pc", dav, works(45));
  const phone = device("phone", dav);
  await connect(phone, await connect(pc));
  let refused = 0;
  dav.beforePut = async (path) => {
    if (!path.includes("/objects/") || dav.puts.length < 12) return;
    refused++;
    throw new SyncTransportError(DROPPED, true);
  };
  await expect(pc.service.run({ kind: "sync" })).rejects.toThrow(DROPPED);
  expect(refused).toBe(3);
  await phone.service.run({ kind: "sync" });
  expect(phone.workspace.size).toBeGreaterThan(5);
});

test("a work whose upload was cut off names the connection as the reason", async () => {
  const dav = new MemoryDav();
  const pc = device("pc", dav, works(2));
  await connect(pc);
  let dropped = false;
  dav.beforePut = async (path) => {
    if (dropped || !path.includes("/objects/")) return;
    dropped = true;
    throw new Error(DROPPED);
  };
  const { issues } = await pc.service.run({ kind: "sync" });
  expect(issues).toHaveLength(1);
  expect(issues[0]?.message).toBe(DROPPED);
  // The page prefers the descriptor, so a generic one would hide the reason.
  expect(issues[0]?.messageText).toBeUndefined();
});
