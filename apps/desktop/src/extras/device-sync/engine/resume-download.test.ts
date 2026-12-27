import {
  syncModelConfigItem,
  syncModelConfigSchema,
  SyncTransportError,
  type SyncItem
} from "@deepwrite/contracts";
import { expect, test } from "vitest";
import { DeviceSyncService } from "./service";
import { MemoryDav, connect, device, item } from "./sync-test-support";

const DROPPED = "网盘连接被拒绝或中断，请检查网络后重试。";
const PACKS = 8;
const KEY = "long-book:longbook_example";

/** A work the cloud holds in several packs: each chapter fills one. */
function longWork(): SyncItem {
  const files: Record<string, string> = {
    "deepwrite.json": "{}",
    "long/index.json": "{}"
  };
  for (let i = 0; i < PACKS; i++)
    files[`long/chapters/chapter_${i}/body.md`] = String(i).repeat(400_000);
  return { kind: "long-book", id: "longbook_example", title: "长篇", files };
}

/** Counts the packs read, and stops answering for them once `limit` were. */
function watchPacks(dav: MemoryDav) {
  const watch = { read: [] as string[], limit: Infinity };
  const get = dav.get.bind(dav);
  dav.get = async (path) => {
    if (!path.includes("/objects/")) return get(path);
    if (watch.read.length >= watch.limit)
      throw new SyncTransportError(DROPPED, true);
    watch.read.push(path);
    return get(path);
  };
  return watch;
}

async function interrupted(works: SyncItem[] = [longWork()], limit = 5) {
  const dav = new MemoryDav();
  const pc = device("pc", dav, works);
  const phone = device("phone", dav);
  await connect(phone, await connect(pc));
  await pc.service.run({ kind: "sync" });
  const written: string[] = [];
  const set = phone.localFiles.set.bind(phone.localFiles);
  phone.localFiles.set = (name, content) => {
    written.push(content);
    return set(name, content);
  };
  const watch = watchPacks(dav);
  watch.limit = limit;
  await phone.service.run({ kind: "sync" });
  const first = [...watch.read];
  watch.read = [];
  watch.limit = Infinity;
  return { dav, phone, watch, first, written };
}
const downloads = (phone: ReturnType<typeof device>) =>
  [...phone.localFiles.keys()].filter((name) => name.includes("downloads"));

test("a work cut off halfway continues with the packs still missing, even after a restart", async () => {
  const { phone, watch, first } = await interrupted();
  expect(phone.workspace.size).toBe(0);
  const restarted = new DeviceSyncService(phone.options);
  const { problems } = await restarted.run({ kind: "sync" });
  expect(problems).toEqual([]);
  expect(phone.workspace.get(KEY)?.files).toEqual(longWork().files);
  expect(first).toHaveLength(5);
  expect(watch.read.filter((path) => first.includes(path))).toEqual([]);
  expect(downloads(phone)).toEqual([]);
});

test("a kept pack that was damaged on this device is fetched again", async () => {
  const { phone } = await interrupted();
  const kept = downloads(phone);
  expect(kept).toHaveLength(5);
  phone.localFiles.set(kept[0]!, "{}");
  const { problems } = await phone.service.run({ kind: "sync" });
  expect(problems).toEqual([]);
  expect(phone.workspace.get(KEY)?.files).toEqual(longWork().files);
});

test("settling another item leaves the unfinished download alone", async () => {
  const { phone } = await interrupted();
  await phone.service.run({
    kind: "resolve",
    key: "book:book_other",
    exit: { kind: "retry" }
  });
  expect(downloads(phone)).toHaveLength(5);
});

test("an API key is never kept in readable form", async () => {
  const model = syncModelConfigItem(
    syncModelConfigSchema.parse({
      id: "model_example",
      label: "测试模型",
      provider: "test",
      modelId: "test-model",
      api: "openai-completions",
      baseUrl: "https://example.test/v1",
      reasoning: false,
      defaultThinkingLevel: "off",
      thinkingLevelOptions: [
        "minimal",
        "low",
        "medium",
        "high",
        "xhigh",
        "max"
      ],
      temperatureOptions: [0.1, 0.7, 1]
    }),
    "synthetic-key-for-test"
  );
  const { phone, written } = await interrupted([model, longWork()], Infinity);
  expect(phone.workspace.has("model-config:model_example")).toBe(true);
  expect(written.join("\n")).toContain("00000");
  expect(written.join("\n")).not.toContain("synthetic-key-for-test");
});

test("moving to another space drops what the last one left unfinished", async () => {
  const { phone } = await interrupted([longWork(), item()], 5);
  expect(downloads(phone).length).toBeGreaterThan(0);
  await connect(phone);
  expect(downloads(phone)).toEqual([]);
});

test("overwriting the cloud notices damage behind a pack this device kept", async () => {
  const dav = new MemoryDav();
  const pc = device("pc", dav, [longWork()]);
  const phone = device("phone", dav);
  const space = await connect(pc);
  await connect(phone, space);
  await pc.service.run({ kind: "sync" });
  await phone.service.run({ kind: "sync" });
  const edited = longWork();
  for (const path of Object.keys(edited.files))
    if (path.endsWith("body.md")) edited.files[path] += "改";
  pc.workspace.set(KEY, edited);
  await pc.service.run({ kind: "sync" });
  // Chapters both devices wrote alike are published by pointing at the packs the cloud has.
  const own = { ...edited, files: { ...edited.files } };
  own.files["long/chapters/chapter_7/body.md"] = "只在手机上改";
  phone.workspace.set(KEY, own);
  const watch = watchPacks(dav);
  watch.limit = 5;
  await phone.service.run({ kind: "sync" });
  watch.limit = Infinity;
  for (const path of watch.read) dav.files.set(path, "{}");
  await phone.service.run({ kind: "overwrite", side: "cloud" });
  const third = device("third", dav);
  await connect(third, space);
  expect((await third.service.run({ kind: "sync" })).problems).toEqual([]);
  expect(third.workspace.get(KEY)?.files).toEqual(own.files);
});
