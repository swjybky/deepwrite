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

test("a deletion is not registered while works in the cloud may still point to it", async () => {
  const dav = new MemoryDav();
  const pc = device("pc", dav, works(1));
  const phone = device("phone", dav);
  await connect(phone, await connect(pc));
  await pc.service.run({ kind: "sync" });
  await phone.service.run({ kind: "sync" });
  pc.workspace.delete("book:book_0");
  for (const work of works(45).slice(1))
    pc.workspace.set(`book:${work.id}`, work);
  dropAfter(dav, 30);
  await expect(pc.service.run({ kind: "sync" })).rejects.toThrow(DROPPED);
  dav.beforePut = null;
  await phone.service.run({ kind: "sync" });
  expect(phone.workspace.has("book:book_0")).toBe(true);
  expect(phone.workspace.size).toBeGreaterThanOrEqual(20);
  await pc.service.run({ kind: "sync" });
  await phone.service.run({ kind: "sync" });
  expect(phone.workspace.has("book:book_0")).toBe(false);
  expect(phone.workspace.size).toBe(44);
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
